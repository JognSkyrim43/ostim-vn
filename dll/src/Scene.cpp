// OStim NG mod API: the player's thread (id 0), its current scene, navigation options, speed, auto mode, stop.
// OStim VN acts only on player threads started through its API (OStimVN.Start / StartScript, OSVTest, OSVCall): those
// are "owned". Any other player thread is ignored (no overlay, no story) unless OStimVN.ini says Show = all.
// Ownership is the thread's own OStim metadata, set on the builder before OThreadBuilder.Start: `osv` (no script),
// `osv:script=<id>`, plus `osv:test` for OSVTest (OStim lower-cases it). OStim's C++ mod API can't read thread metadata,
// so at the start event we ask OStim's Papyrus OThread.GetMetadata(thread) and decide when it answers (a frame or two).
// Only if that call can't be made (OStim's scripts missing) the last API start's pending script is used instead.
// OStim calls our event callback under its own callback mutex, from whatever thread fired the event: the callback
// only copies the event and queues the work onto the game thread (SKSE task queue).
#include "OSV.h"
#include "IdIndex.h"

#include "Climax.h"
#include "StoryLifetime.h"
#include "OStimVN_OStimAPI.h"

namespace OSV::Scene
{
	namespace
	{
		namespace TA = OStimAPI::Thread;
		namespace SA = OStimAPI::Scene;

		constexpr const char* kPlugin = "OStimVN";
		constexpr int         kEndLingerMs = 4000;   // the page stays up this long after the scene ends
		constexpr const char* kMetaOwn = "osv";            // thread metadata: started through OStim VN
		constexpr const char* kMetaScript = "osv:script=";   // ... playing this script (lower case)
		constexpr const char* kMetaQuestRun = "osv:quest-run=";
		constexpr const char* kMetaTest = "osv:test";      // ... as a dev test (OSVTest)

		TA::IThreadInterface* g_thread = nullptr;
		SA::ISceneInterface*  g_scene = nullptr;
		std::atomic<bool>     g_active{ false };
		std::atomic<std::uint32_t> g_threadId{ 0 };
		std::atomic<std::uint64_t> g_epoch{ 0 };   // bumps on every start / end, so a stale poller stops
		std::uint64_t         g_climaxThread = 0;    // generation from OStim's player-thread start callback
		std::string           g_lastSent;            // last state JSON sent (game thread only)
		std::string           g_test;                // the running thread is this dev test ("" = none; game thread only)
		std::string           g_pendingTest;         // a dev test asked OStim for a thread (game thread only)
		std::string           g_pendingTestRun;
		std::string           g_script;              // the script the page plays in the running thread ("" = none; game thread only)
		std::string           g_scriptRun;           // selected for the page, cleared when its run ends
		std::string           g_playingRun;          // the Director has started this run
		StoryLifetime         g_storyLifetime;
		json                  g_offers = json::array();   // scripts with trigger "manual" the player may start (game thread only)
		bool                  g_pendingOwn = false;  // OStimVN.Start asked OStim for a thread that hasn't started yet (game thread only)
		std::string           g_pendingScript;       // ... with this script ("" = none yet)
		std::string           g_pendingRun;
		std::string           g_pendingQuestRun;     // request made just before the builder starts
		std::string           g_startQuestRun;       // request observed at the current OStim start boundary
		std::uint64_t         g_startSeq = 0;        // bumps on every start / end event: a late metadata answer for an old one is dropped
		bool                  g_owned = false;       // the running player thread was started through OStim VN
		std::map<std::string, std::uint32_t> g_roles;          // the cast bound to the thread's actors: role -> FormID (state.roles)
		std::map<std::string, std::uint32_t> g_pendingRoles;   // ... as OStimVN.StartScript bound it (Scripts::LastPick), for the pending script
		std::vector<std::uint32_t>           g_pendingActors;  // ... and the actors it ordered
		std::string           g_pendingStart;        // the scene the pending script starts in (a warning when OStim drops it)
		OStimAPI::Plugin::ThreadInterface* g_threads = nullptr;   // OStim's plugin interface "Threads" (setStartingNodeSafe), or null

		std::map<std::string, std::uint32_t> FormIds(const std::map<std::string, RE::Actor*>& a_roles)
		{
			std::map<std::string, std::uint32_t> out;
			for (const auto& [r, a] : a_roles)
				if (a) out[r] = a->GetFormID();
			return out;
		}

		std::string Str(const char* a_s) { return a_s ? std::string(a_s) : std::string(); }

		void SelectStory(const std::string& a_script, std::string a_run = {})
		{
			g_script = a_script;
			g_scriptRun = std::move(a_run);
			if (!g_script.empty() && g_scriptRun.empty()) g_scriptRun = Scripts::NewRunId();
		}

		std::string ActorName(std::uint32_t a_formID)
		{
			const auto a = RE::TESForm::LookupByID<RE::Actor>(a_formID);
			return a ? Str(a->GetDisplayFullName()) : std::string();
		}

		json PlayerInfo()
		{
			json p = json::object();
			if (const auto pc = RE::PlayerCharacter::GetSingleton()) {
				p["name"] = Str(pc->GetDisplayFullName());
				const auto race = pc->GetRace();
				p["race"] = race ? Str(race->GetName()) : std::string();
				p["formId"] = pc->GetFormID();
			}
			return p;
		}

		void Poll(std::uint64_t a_epoch)
		{
			std::thread([a_epoch]() {
				while (g_epoch.load() == a_epoch && g_active.load()) {
					std::this_thread::sleep_for(std::chrono::milliseconds(GetSettings().pollMs));
					if (g_epoch.load() != a_epoch) break;
					SKSE::GetTaskInterface()->AddTask([a_epoch]() {
						if (g_epoch.load() == a_epoch && g_active.load()) {
							Camera::Tick(g_threadId.load());
							Push("tick", false);
						}
					});
				}
			}).detach();
		}

		std::string Lower(std::string a_s)
		{
			std::ranges::transform(a_s, a_s.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
			return a_s;
		}

		std::string ScriptFromMeta(const std::string& a_id)
		{
			// OStim lowercases the metadata. An API start already has the exact selected version.
			if (FoldId(g_pendingScript) == FoldId(a_id)) return g_pendingScript;
			return Scripts::CanonicalId(a_id);
		}

		class MetaCallback : public RE::BSScript::IStackCallbackFunctor
		{
		public:
			explicit MetaCallback(std::function<void(bool, std::vector<std::string>)> a_then) :
				_then(std::move(a_then)) {}
			void operator()(RE::BSScript::Variable a_result) override
			{
				bool                     ok = false;
				std::vector<std::string> meta;
				if (a_result.IsNoneArray()) ok = true;   // no metadata
				else if (a_result.IsArray()) {
					ok = true;
					if (const auto arr = a_result.GetArray())
						for (const auto& v : *arr)
							if (v.IsString()) meta.emplace_back(v.GetString());
				}
				SKSE::GetTaskInterface()->AddTask([then = _then, ok, meta = std::move(meta)]() { then(ok, meta); });
			}
			void SetObject(const RE::BSTSmartPointer<RE::BSScript::Object>&) override {}

		private:
			std::function<void(bool, std::vector<std::string>)> _then;
		};

		class SequenceStopCallback : public RE::BSScript::IStackCallbackFunctor
		{
		public:
			SequenceStopCallback(std::uint64_t a_epoch, std::function<void()> a_done) : _epoch(a_epoch), _done(std::move(a_done)) {}
			void operator()(RE::BSScript::Variable) override
			{
				SKSE::GetTaskInterface()->AddTask([epoch = _epoch, done = _done]() {
					if (g_epoch.load() == epoch) done();
				});
			}
			void SetObject(const RE::BSTSmartPointer<RE::BSScript::Object>&) override {}

		private:
			std::uint64_t         _epoch;
			std::function<void()> _done;
		};

		void Decide(std::uint32_t a_id, bool a_metaOk, const std::vector<std::string>& a_meta);
		void ChainOnNode();   // the chain step (Chain, below)
		void ChainClear();

		// the start event: ask OStim for the thread's metadata, decide when it answers
		void OnStart(std::uint32_t a_id, std::uint64_t a_climaxThread)
		{
			if (a_climaxThread <= g_climaxThread) return;
			g_climaxThread = a_climaxThread;
			g_startQuestRun = g_pendingQuestRun;
			const auto seq = ++g_startSeq;
			if (!Climax::CurrentThread(a_climaxThread)) return;
			const auto then = [a_id, seq, a_climaxThread](bool a_ok, const std::vector<std::string>& a_meta) {
				if (g_startSeq != seq || !Climax::CurrentThread(a_climaxThread)) {
					logger::info("scene start (thread {}): ended before its metadata came back; ignored", a_id);
					return;
				}
				Decide(a_id, a_ok, a_meta);
			};
			const auto vm = RE::BSScript::Internal::VirtualMachine::GetSingleton();
			RE::BSTSmartPointer<RE::BSScript::IStackCallbackFunctor> cb{ new MetaCallback(then) };
			const auto args = RE::MakeFunctionArguments(static_cast<std::int32_t>(a_id));
			if (!vm || !vm->DispatchStaticCall("OThread", "GetMetadata", args, cb)) {
				logger::warn("scene start (thread {}): OThread.GetMetadata could not be called (OStim's scripts?); using the last API start instead", a_id);
				then(false, {});
			}
		}

		void Decide(std::uint32_t a_id, bool a_metaOk, const std::vector<std::string>& a_meta)
		{
			g_threadId = a_id;
			g_active = true;
			const auto epoch = ++g_epoch;
			g_lastSent.clear();
			g_test.clear();
			// whose thread, and which script: the thread's metadata (OStimVN.Start / OSVTest set it on the builder)
			bool        own = false, test = false;
			std::string script, questRun;
			if (a_metaOk) {
				for (const auto& m : a_meta) {
					const auto key = FoldId(m);
					if (key == kMetaOwn) own = true;
					else if (key == kMetaTest) test = true;
					else if (key.starts_with(kMetaQuestRun)) questRun = key.substr(std::strlen(kMetaQuestRun));
					else if (key.starts_with(kMetaScript)) {
						own = true;
						script = ScriptFromMeta(m.substr(std::strlen(kMetaScript)));
					}
				}
				test = test && own && !script.empty();
				// an API start that this thread is not (OStim refused it after Start returned, or another one won): drop it
				const bool wasOurs = own && !test && g_pendingScript == script && g_pendingQuestRun == questRun;
				if (g_pendingOwn && !g_pendingScript.empty() && !wasOurs) {
					logger::warn("scene start (thread {}): not the thread OStimVN.Start asked for; script {} dropped", a_id, g_pendingScript);
					if (g_pendingQuestRun.empty()) Scripts::SendRunEnd(g_pendingScript, g_pendingRun, -1.0f);
					else Quests::FailRun(g_pendingQuestRun);
				}
				if (g_startQuestRun != questRun) Quests::FailRun(g_startQuestRun);
			} else {
				// fallback: the last API start that hasn't started yet
				test = !g_pendingTest.empty();
				own = test || g_pendingOwn;
				script = test ? g_pendingTest : g_pendingScript;
				questRun = g_pendingQuestRun;
			}
			const bool apiStart = own && !test && !g_pendingScript.empty() && g_pendingScript == script && g_pendingQuestRun == questRun;
			std::string run;
			if (apiStart) run = g_pendingRun;
			else if (test && script == g_pendingTest) run = g_pendingTestRun;
			const auto pendingRoles = g_pendingRoles;
			const auto pendingActors = g_pendingActors;
			const auto pendingStart = g_pendingStart;
			g_pendingTest.clear();
			g_pendingTestRun.clear();
			g_pendingScript.clear();
			g_pendingRun.clear();
			g_pendingQuestRun.clear();
			g_startQuestRun = questRun;
			g_pendingRoles.clear();
			g_pendingActors.clear();
			g_pendingStart.clear();
			g_pendingOwn = false;
			g_roles.clear();
			g_owned = own;
			if (test) g_test = script;
			SelectStory(script, std::move(run));
			std::string metaText;
			for (const auto& m : a_meta) metaText += (metaText.empty() ? "" : ",") + m;
			logger::info("scene start (thread {}): metadata {}", a_id, a_metaOk ? "[" + metaText + "]" : std::string("unreadable"));
			if (!g_owned && !GetSettings().showAll) {
				// a scene the player or another mod started on its own: not ours
				g_active = false;
				SelectStory({});
				g_offers = json::array();
				logger::info("scene start (thread {}): not started through OStim VN, ignored (Show=api)", a_id);
				if (View::Shown()) View::Hide("scene not started through OStim VN");   // the last scene's page may still linger
				return;
			}
			const auto actors = Actors();
			const auto sceneNow = Str(g_thread ? g_thread->GetCurrentSceneID(a_id) : nullptr);
			// OStim starts in the given scene only when the actors, in the order given, fulfil it (ThreadStarter.cpp);
			// otherwise it sorts them, may ask questions, and picks a random scene
			if (apiStart && !pendingStart.empty() && Lower(sceneNow) != Lower(pendingStart))
				logger::warn("scene start (thread {}): OStim did not start in {} but in {}: the actors in that order don't fulfil it (their actor types, sexes or "
							 "requirements), so OStim dropped it and ordered the actors itself", a_id, pendingStart, sceneNow);
			// a bound story is checked again with the actors OStim really started (it may have changed their order or set). A
			// story id (OStimVN.Start(builder, storyId)) plays the version that fits them. The cast as StartScript bound it
			// is kept when the actors are the same (a role keeps its actor); else it is bound on OStim's order.
			if (!g_script.empty() && g_test.empty()) {
				std::map<std::string, RE::Actor*> given;
				if (apiStart && !pendingRoles.empty() && pendingActors.size() == actors.size() &&
					std::ranges::all_of(actors, [&](RE::Actor* a) { return std::ranges::find(pendingActors, a->GetFormID()) != pendingActors.end(); }))
					for (const auto& [r, f] : pendingRoles)
						if (const auto a = RE::TESForm::LookupByID<RE::Actor>(f)) given[r] = a;
				const auto pick = Scripts::Choose(g_script, actors, false, given.empty() ? nullptr : &given);
				if (!pick.why.empty()) {
					logger::warn("scene start (thread {}): script {} can't play with these actors ({}); the scene runs without it", a_id, g_script, pick.why);
					if (questRun.empty()) Scripts::SendRunEnd(g_script, g_scriptRun, -1.0f);
					else Quests::FailRun(questRun, g_script);
					SelectStory({});
				} else {
					if (pick.id != g_script) logger::info("scene start (thread {}): story {} plays its version {}", a_id, g_script, pick.id);
					g_script = pick.id;
					g_roles = FormIds(pick.roles);
				}
			} else if (!g_script.empty()) {
				g_roles = FormIds(Scripts::Roles(g_script, actors));   // a dev test: bound on OStim's order
			}
			if (!g_script.empty() && Quests::BindRun(questRun, epoch, g_script))
				g_scriptRun = questRun;
			if (g_script.empty() && g_thread) {
				const auto pick = Scripts::AutoFor(sceneNow, actors);
				SelectStory(pick.id);
				g_roles = FormIds(pick.roles);
			}
			g_offers = g_script.empty() ? Scripts::Offers(Actors()) : json::array();
			logger::info("scene start (thread {}, {}){}{}{}", a_id, Str(g_thread ? g_thread->GetCurrentSceneID(a_id) : nullptr), g_owned ? "" : " - not OStim VN's (Show=all)",
				g_test.empty() ? "" : " - test " + g_test, g_script.empty() ? "" : " - script " + g_script);
			if (!GetSettings().enabled) {
				logger::info("OStimVN.ini Enabled = 0: overlay stays hidden");
				return;
			}
			View::Show("scene start");
			View::Send(json{ { "type", "start" }, { "data", State() } }.dump());
			g_lastSent = State().dump();
			Poll(epoch);
		}

		void FinishStory(const std::string& a_script, std::uint64_t a_epoch, const std::string& a_beat, bool a_completed)
		{
			const auto run = std::exchange(g_playingRun, {});
			if (g_scriptRun == run) g_scriptRun.clear();
			Scripts::SendRunEnd(a_script, run, a_completed ? 1.0f : 0.0f);
			Quests::EndRun(a_epoch, run, a_script, a_beat, a_completed);
		}

		void OnEnd(std::uint32_t a_id, std::uint64_t a_boundary)
		{
			if (a_boundary != g_climaxThread + 2) return;
			++g_startSeq;   // a start whose metadata hasn't come back yet is over
			Quests::FailRun(g_startQuestRun);
			if (!g_startQuestRun.empty()) ClearPendingScript(g_startQuestRun);
			g_startQuestRun.clear();
			ChainClear();
			if (!g_active.exchange(false)) return;
			const auto closingEpoch = g_epoch.load();
			if (const auto script = g_storyLifetime.EndFromThread(closingEpoch); !script.empty())
				FinishStory(script, closingEpoch, {}, false);
			// A quest can own this scene even if the page never started its story.
			Quests::AbortBoundRun(closingEpoch);
			++g_epoch;
			Camera::SceneEnd();
			logger::info("scene end (thread {})", a_id);
			g_test.clear();
			SelectStory({});
			g_roles.clear();
			g_owned = false;
			g_offers = json::array();
			View::Send(R"({"type":"end","data":{}})");
			// the mouse goes back to the game at once; the page stays up a few seconds so the end lines can be read,
			// unless the next scene has started by then (the epoch moved)
			View::SetCursor(false, "scene end");
			const auto epoch = g_epoch.load();
			std::thread([epoch]() {
				std::this_thread::sleep_for(std::chrono::milliseconds(kEndLingerMs));
				SKSE::GetTaskInterface()->AddTask([epoch]() {
					if (g_epoch.load() == epoch && !g_active.load()) View::Hide("scene end");
				});
			}).detach();
		}

		void OnThreadEvent(TA::ThreadEvent a_type, std::uint32_t a_id, void*)
		{
			// OStim's callback mutex is held here: queue the work, call nothing back into OStim
			const auto climaxThread = a_type == TA::ThreadEvent::ThreadStarted || a_type == TA::ThreadEvent::ThreadEnded
				? Climax::ThreadBoundary() : 0;
			SKSE::GetTaskInterface()->AddTask([a_type, a_id, climaxThread]() {
				switch (a_type) {
				case TA::ThreadEvent::ThreadStarted: OnStart(a_id, climaxThread); break;
				case TA::ThreadEvent::ThreadEnded: OnEnd(a_id, climaxThread); break;
				case TA::ThreadEvent::NodeChanged:
					if (g_active.load()) {
						if (View::Shown()) View::Send(json{ { "type", "node" }, { "data", State() } }.dump());
						g_lastSent = State().dump();
						ChainOnNode();
					}
					break;
				default: break;
				}
			});
		}

		bool Ready(std::string& a_err)
		{
			if (!g_thread) {
				a_err = "OStim API not available";
				return false;
			}
			if (!g_active.load() || !g_thread->IsThreadValid(g_threadId.load())) {
				a_err = "no OStim scene is running";
				return false;
			}
			return true;
		}
	}

	void Init()
	{
		const auto ostim = GetModuleHandleW(L"OStim.dll");
		if (!ostim) {
			logger::error("OStim.dll is not loaded; OStim VN does nothing");
			return;
		}
		const auto reqThread = reinterpret_cast<TA::RequestFn>(reinterpret_cast<void*>(GetProcAddress(ostim, "RequestPluginAPI_Thread")));
		const auto reqScene = reinterpret_cast<SA::RequestFn>(reinterpret_cast<void*>(GetProcAddress(ostim, "RequestPluginAPI_Scene")));
		const REL::Version ver(0, 1, 0, 0);
		g_thread = reqThread ? reqThread(TA::InterfaceVersion::V1, kPlugin, ver) : nullptr;
		g_scene = reqScene ? reqScene(SA::InterfaceVersion::V1, kPlugin, ver) : nullptr;
		logger::info("OStim API: thread {} scene {}", g_thread ? "ok" : "MISSING", g_scene ? "ok" : "MISSING");
		if (!g_thread) {
			logger::error("OStim thread API missing (OStim Standalone 7.4a+ is needed); OStim VN does nothing");
			return;
		}
		Climax::Install(ostim);   // kPostLoad, before OStim starts threads
		g_thread->RegisterEventCallback(&OnThreadEvent, nullptr);
		logger::info("OStim thread events registered");
		// OStim's plugin interface: its own check whether actors in an order fulfil a scene (Scripts' start order)
		namespace PI = OStimAPI::Plugin;
		const auto reqMap = reinterpret_cast<PI::RequestMapFn>(reinterpret_cast<void*>(GetProcAddress(ostim, "requestInterfaceMap")));
		const auto map = reqMap ? reqMap() : nullptr;
		const auto threads = map ? static_cast<PI::ThreadInterface*>(map->queryInterface(PI::ThreadInterface::NAME)) : nullptr;
		const auto version = threads ? threads->getVersion() : 0u;
		g_threads = version >= PI::kSafeStartVersion ? threads : nullptr;
		logger::info("OStim plugin interface Threads: {} (version {:08X}); start scenes are {}checked with OStim's own actor conditions", threads ? "ok" : "missing",
			version, g_threads ? "" : "NOT ");
	}

	bool Available() { return g_thread != nullptr; }
	bool Active() { return g_active.load(); }

	json State()
	{
		json s = json::object();
		s["active"] = g_active.load();
		s["cursor"] = View::CursorOn();
		s["player"] = PlayerInfo();
		s["ostim"] = g_thread != nullptr;
		s["canAuto"] = g_scene != nullptr;
		s["test"] = g_test;
		s["script"] = g_script;   // the version that plays (docs/versions.md)
		s["sceneEpoch"] = g_epoch.load();
		// the cast bound to the actors, role -> FormID (once, when the story was picked: a role keeps its actor in any slot)
		s["roles"] = json::object();
		for (const auto& [r, f] : g_roles) s["roles"][r] = f;
		s["story"] = g_script.empty() ? std::string() : Scripts::Story(g_script);
		s["owned"] = g_owned;
		s["offers"] = g_offers;
		s["web"] = Web::Base();   // the local web server: the page reads portraits from it
		// the game's language (Skyrim.ini sLanguage, e.g. "ENGLISH", "RUSSIAN"): the page's "Auto" dialogue language
		if (const auto lang = RE::GetINISetting("sLanguage:General"); lang && lang->GetType() == RE::Setting::Type::kString && lang->GetString()) {
			s["lang"] = std::string(lang->GetString());
		}
		if (!g_thread || !g_active.load()) return s;
		const auto id = g_threadId.load();
		if (!g_thread->IsThreadValid(id)) {
			s["active"] = false;
			return s;
		}
		s["thread"] = id;
		s["sceneId"] = Str(g_thread->GetCurrentSceneID(id));
		s["name"] = Str(g_thread->GetCurrentNodeName(id));
		s["speed"] = g_thread->GetCurrentSpeed(id);
		s["maxSpeed"] = g_thread->GetMaxSpeed(id);
		s["auto"] = g_thread->IsAutoMode(id);
		s["transition"] = g_thread->IsTransition(id);
		s["sequence"] = g_thread->IsInSequence(id);
		s["locked"] = g_thread->IsPlayerControlDisabled(id);

		TA::ActorData actors[8]{};
		const auto    na = g_thread->GetActors(id, actors, 8);
		json          ja = json::array();
		for (std::uint32_t i = 0; i < na; ++i) {
			const auto& a = actors[i];
			const auto actor = RE::TESForm::LookupByID<RE::Actor>(a.formID);
			ja.push_back({ { "formId", a.formID }, { "id", Characters::IdOf(actor) }, { "name", ActorName(a.formID) }, { "female", a.isFemale },
				{ "excitement", static_cast<int>(a.excitement + 0.5f) }, { "climaxes", a.timesClimaxed },
				{ "player", RE::PlayerCharacter::GetSingleton() && a.formID == RE::PlayerCharacter::GetSingleton()->GetFormID() } });
		}
		s["actors"] = std::move(ja);

		TA::NavigationData nav[64]{};
		const auto         nn = g_thread->GetNavigationOptions(id, nav, 64);
		json               jn = json::array();
		for (std::uint32_t i = 0; i < nn; ++i) {
			jn.push_back({ { "sceneId", Str(nav[i].sceneId) }, { "dest", Str(nav[i].destinationId) },
				{ "label", Str(nav[i].description) }, { "transition", nav[i].isTransition } });
		}
		s["options"] = std::move(jn);
		return s;
	}

	void Push(const char* a_why, bool a_force)
	{
		if (!View::Shown()) return;
		auto       s = State();
		const auto text = s.dump();
		if (!a_force && text == g_lastSent) return;
		g_lastSent = text;
		View::Send(json{ { "type", "state" }, { "data", std::move(s) } }.dump());
		logger::debug("state pushed ({})", a_why);
	}

	bool Navigate(const std::string& a_sceneId, std::string& a_err)
	{
		if (!Ready(a_err)) return false;
		const auto r = g_thread->NavigateToScene(g_threadId.load(), a_sceneId.c_str());
		if (r != TA::APIResult::OK) {
			a_err = "OStim refused the scene change";
			return false;
		}
		logger::info("navigate -> {}", a_sceneId);
		return true;
	}

	// Straight to any scene, as OStim's scene search does (NavigateToSearchResult: ChangeNode, no transition, no actor
	// condition check). Used by the Director when the current scene has no move that lands in a script beat's scene.
	// OStim's jump checks nothing (ChangeNode): a scene with another actor count is refused here (the extra actor would
	// keep its old animation, or a slot would stay empty), and so is one whose slot types (npc, a creature type) don't
	// match the actors' (once the scene files are read), or that needs other furniture than the running scene. Pairing versions are checked against the scenes at load.
	bool Jump(const std::string& a_sceneId, std::string& a_err)
	{
		if (!Ready(a_err)) return false;
		// the actor count from the scene files (Scenes.cpp); OStim's GetSceneInfo leaves Node::numActors unset (0) in
		// OStim NG's source, so its count is used only when it says something
		std::uint32_t want = 0;
		if (const auto types = Scenes::SlotTypes(a_sceneId)) want = static_cast<std::uint32_t>(types->size());
		else if (TA::SceneSearchResult info{}; g_thread->GetSceneInfo(a_sceneId.c_str(), &info)) want = info.actorCount;
		if (want > 0) {
			const auto have = g_thread->GetActorCount(g_threadId.load());
			if (want != have) {
				a_err = "scene " + a_sceneId + " has " + std::to_string(want) + " actors, the running scene has " + std::to_string(have);
				logger::warn("jump -> {} refused: {}", a_sceneId, a_err);
				return false;
			}
		}
		if (const auto types = Scenes::SlotTypes(a_sceneId)) {
			const auto actors = Actors();
			for (std::size_t i = 0; i < actors.size() && i < types->size(); ++i) {
				const auto t = Scenes::ActorType(actors[i]);
				if (t == (*types)[i]) continue;
				a_err = "scene " + a_sceneId + " slot " + std::to_string(i + 1) + " is for '" + (*types)[i] + "', the actor there is '" + t + "'";
				logger::warn("jump -> {} refused: {}", a_sceneId, a_err);
				return false;
			}
		}
		// furniture, as OStim offers moves (GetNavigationOptions): the thread's furniture type must be the scene's type or
		// a subtype of it ("doublebed" takes "bed" and standing ("none") scenes; no furniture takes no bed scene). The C++
		// API doesn't give the thread's furniture, so the running scene's type stands in for it: refused only when
		// neither type is a child of the other (a doublebed thread in a "bed" scene may still jump to a "doublebed" one).
		if (const auto want = Scenes::FurnitureOf(a_sceneId)) {
			const auto cur = Str(g_thread->GetCurrentSceneID(g_threadId.load()));
			if (const auto have = Scenes::FurnitureOf(cur); have && !Scenes::FurnitureChildOf(*have, *want) && !Scenes::FurnitureChildOf(*want, *have)) {
				a_err = "scene " + a_sceneId + (want->empty() ? " is for no furniture" : " is for a " + *want) + ", the running scene " +
				        (have->empty() ? "has no furniture" : "is on a " + *have);
				logger::warn("jump -> {} refused: {}", a_sceneId, a_err);
				return false;
			}
		}
		const auto r = g_thread->NavigateToSearchResult(g_threadId.load(), a_sceneId.c_str());
		if (r != TA::APIResult::OK) {
			a_err = r == TA::APIResult::Failed ? "OStim has no scene '" + a_sceneId + "'" : "OStim refused the jump";
			return false;
		}
		logger::info("jump -> {}", a_sceneId);
		return true;
	}

	bool SetSpeed(std::int32_t a_speed, std::string& a_err)
	{
		if (!Ready(a_err)) return false;
		const auto id = g_threadId.load();
		const auto speed = std::clamp(a_speed, 0, std::max(0, g_thread->GetMaxSpeed(id)));
		if (g_thread->SetSpeed(id, speed) != TA::APIResult::OK) {
			a_err = "OStim refused the speed";
			return false;
		}
		logger::info("speed -> {}", speed);
		return true;
	}

	// A beat's clothes (docs/reference.md section 9, `undress` / `dress`): OStim's own OActor.Undress / UndressPartial /
	// Redress / RedressPartial (Papyrus), so OStim keeps track of what it took off and puts it back on when the scene
	// ends. a_list: [{ formId, dress: bool, mask: biped slot mask, 0 = everything }]. Only actors of the running scene.
	// OStim does nothing while the thread has its "no undressing" flag (setup.undress false, OThreadBuilder.NoUndressing).
	bool Clothes(const json& a_list, std::string& a_err)
	{
		if (!Ready(a_err)) return false;
		if (!a_list.is_array()) {
			a_err = "clothes: a list expected";
			return false;
		}
		const auto vm = RE::BSScript::Internal::VirtualMachine::GetSingleton();
		if (!vm) {
			a_err = "no Papyrus VM";
			return false;
		}
		const auto actors = Actors();
		for (const auto& e : a_list) {
			if (!e.is_object()) continue;
			const auto formId = e.value("formId", std::uint32_t{ 0 });
			const auto it = std::find_if(actors.begin(), actors.end(), [&](RE::Actor* a) { return a->GetFormID() == formId; });
			if (it == actors.end()) {
				logger::warn("clothes: {:08X} is not in the scene", formId);
				continue;
			}
			const bool dress = e.value("dress", false);
			const auto mask = static_cast<std::int32_t>(e.value("mask", std::uint32_t{ 0 }));
			RE::BSTSmartPointer<RE::BSScript::IStackCallbackFunctor> none;
			RE::Actor* actor = *it;
			bool sent;
			if (mask == 0) {
				const auto args = RE::MakeFunctionArguments(std::move(actor));
				sent = vm->DispatchStaticCall("OActor", dress ? "Redress" : "Undress", args, none);
			} else {
				const auto args = RE::MakeFunctionArguments(std::move(actor), std::int32_t{ mask });
				sent = vm->DispatchStaticCall("OActor", dress ? "RedressPartial" : "UndressPartial", args, none);
			}
			logger::info("clothes: {} {} {}{}", dress ? "dress" : "undress", ActorName(formId), mask ? fmt::format("slots {:08X}", static_cast<std::uint32_t>(mask)) : std::string("all"),
				sent ? "" : " (OActor could not be called)");
		}
		return true;
	}

	// What a beat does to the people in it (docs/reference.md section 9d, view/js/actions.js): OStim's own OActor
	// functions (Papyrus). a_list: [{ formId, act, value }], act: expression (value: an expression event, "none" clears),
	// excitement (0-100), stall, permit, climax (ignores a stall), equip / unequip (value: an equip object type), mute,
	// unmute. Only actors of the running scene. OStim takes equip objects off and unmutes at the scene's end.
	bool ActorOps(const json& a_list, std::string& a_err)
	{
		if (!Ready(a_err)) return false;
		if (!a_list.is_array()) {
			a_err = "actors: a list expected";
			return false;
		}
		const auto vm = RE::BSScript::Internal::VirtualMachine::GetSingleton();
		if (!vm) {
			a_err = "no Papyrus VM";
			return false;
		}
		const auto actors = Actors();
		for (const auto& e : a_list) {
			if (!e.is_object()) continue;
			const auto formId = e.value("formId", std::uint32_t{ 0 });
			const auto act = e.value("act", std::string());
			const auto it = std::find_if(actors.begin(), actors.end(), [&](RE::Actor* a) { return a->GetFormID() == formId; });
			if (it == actors.end()) {
				logger::warn("actors: {:08X} is not in the scene ({})", formId, act);
				continue;
			}
			RE::BSTSmartPointer<RE::BSScript::IStackCallbackFunctor> none;
			RE::Actor*  actor = *it;
			std::string text = e.contains("value") && e["value"].is_string() ? e["value"].get<std::string>() : std::string();
			bool        sent = false, known = true;
			if (act == "expression") {
				if (text.empty() || text == "none") {
					auto args = RE::MakeFunctionArguments(std::move(actor));
					sent = vm->DispatchStaticCall("OActor", "ClearExpression", args, none);
				} else {
					auto args = RE::MakeFunctionArguments(std::move(actor), RE::BSFixedString(text));
					sent = vm->DispatchStaticCall("OActor", "PlayExpression", args, none);
				}
			} else if (act == "excitement") {
				const auto v = e.contains("value") && e["value"].is_number() ? std::clamp(e["value"].get<float>(), 0.0f, 100.0f) : 0.0f;
				text = fmt::format("{}", v);
				auto args = RE::MakeFunctionArguments(std::move(actor), float{ v });
				sent = vm->DispatchStaticCall("OActor", "SetExcitement", args, none);
			} else if (act == "stall" || act == "permit" || act == "mute" || act == "unmute") {
				const char* fn = act == "stall" ? "StallClimax" : act == "permit" ? "PermitClimax" : act == "mute" ? "Mute" : "Unmute";
				auto        args = RE::MakeFunctionArguments(std::move(actor));
				sent = vm->DispatchStaticCall("OActor", fn, args, none);
			} else if (act == "climax") {
				auto args = RE::MakeFunctionArguments(std::move(actor), bool{ true });
				sent = vm->DispatchStaticCall("OActor", "Climax", args, none);
			} else if ((act == "equip" || act == "unequip") && !text.empty()) {
				auto args = RE::MakeFunctionArguments(std::move(actor), RE::BSFixedString(text));
				sent = vm->DispatchStaticCall("OActor", act == "equip" ? "EquipObject" : "UnequipObject", args, none);
			} else {
				known = false;
			}
			if (!known) logger::warn("actors: unknown act '{}'", act);
			else logger::info("actors: {} {}{}{}", act, ActorName(formId), text.empty() ? "" : " " + text, sent ? "" : " (OActor could not be called)");
		}
		return true;
	}

	// A beat's sequence: OThread.PlaySequence (navigate to its first scene when OStim can, else warp there). OStim does
	// nothing when it has no such sequence or the actors don't fit it; the page sees state.sequence stay false.
	bool PlaySequence(const std::string& a_id, std::string& a_err)
	{
		if (!Ready(a_err)) return false;
		if (a_id.empty()) {
			a_err = "sequence: no id";
			return false;
		}
		const auto vm = RE::BSScript::Internal::VirtualMachine::GetSingleton();
		if (!vm) {
			a_err = "no Papyrus VM";
			return false;
		}
		RE::BSTSmartPointer<RE::BSScript::IStackCallbackFunctor> none;
		auto args = RE::MakeFunctionArguments(static_cast<std::int32_t>(g_threadId.load()), RE::BSFixedString(a_id), bool{ true }, bool{ false });
		if (!vm->DispatchStaticCall("OThread", "PlaySequence", args, none)) {
			a_err = "OThread.PlaySequence could not be called";
			return false;
		}
		logger::info("sequence -> {}", a_id);
		return true;
	}

	bool StopSequence(std::function<void()> a_done, std::string& a_err)
	{
		if (!Ready(a_err)) return false;
		const auto id = g_threadId.load();
		const auto scene = Str(g_thread->GetCurrentSceneID(id));
		if (scene.empty()) {
			a_err = "stopSequence: no current OStim scene";
			return false;
		}
		const auto vm = RE::BSScript::Internal::VirtualMachine::GetSingleton();
		if (!vm) {
			a_err = "no Papyrus VM";
			return false;
		}
		// WarpTo clears OStim's node queue even when the scene stays the same.
		RE::BSTSmartPointer<RE::BSScript::IStackCallbackFunctor> cb{ new SequenceStopCallback(g_epoch.load(), std::move(a_done)) };
		auto args = RE::MakeFunctionArguments(static_cast<std::int32_t>(id), RE::BSFixedString(scene), bool{ false });
		if (!vm->DispatchStaticCall("OThread", "WarpTo", args, cb)) {
			a_err = "OThread.WarpTo could not be called";
			return false;
		}
		logger::info("stop sequence -> {}", scene);
		return true;
	}

	bool SetAuto(bool a_on, std::string& a_err)
	{
		if (!Ready(a_err)) return false;
		if (!g_scene) {
			a_err = "OStim scene API missing";
			return false;
		}
		if (g_scene->SetAutoMode(kPlugin, g_threadId.load(), a_on) != SA::APIResult::OK) {
			a_err = "OStim refused auto mode";
			return false;
		}
		logger::info("OStim auto mode -> {}", a_on);
		return true;
	}

	bool Stop(std::string& a_err)
	{
		if (!Ready(a_err)) return false;
		if (!g_scene) {
			a_err = "OStim scene API missing";
			return false;
		}
		if (g_scene->StopScene(kPlugin, g_threadId.load()) != SA::APIResult::OK) {
			a_err = "OStim refused to stop";
			return false;
		}
		logger::info("stop requested");
		return true;
	}

	bool IntendedSexOnly() { return g_thread && g_thread->IsIntendedSexOnly(); }

	std::string SceneSpelling(const std::string& a_sceneId)
	{
		if (!g_thread || a_sceneId.empty()) return {};
		TA::SceneSearchResult info{};
		return g_thread->GetSceneInfo(a_sceneId.c_str(), &info) && info.sceneId ? Str(info.sceneId) : std::string();
	}

	std::optional<bool> FulfilsStart(const std::vector<RE::Actor*>& a_actors, const std::string& a_sceneId)
	{
		// OStim's getNodeById on an unknown id gives null and setStartingNodeSafe would read it: known scenes only
		if (!g_threads || a_actors.empty() || SceneSpelling(a_sceneId).empty()) return std::nullopt;
		std::vector<void*> list(a_actors.begin(), a_actors.end());
		const auto b = g_threads->createThreadBuilder(static_cast<std::uint32_t>(list.size()), list.data());
		if (!b) return std::nullopt;   // an actor is not eligible: OStim's Create refuses it, and the start says so
		const bool ok = b->setStartingNodeSafe(a_sceneId.c_str());
		b->cancel();   // deletes the builder (OStim's own allocation)
		return ok;
	}

	bool SceneExists(const std::string& a_sceneId)
	{
		if (!g_thread || a_sceneId.empty()) return true;
		TA::SceneSearchResult info{};
		return g_thread->GetSceneInfo(a_sceneId.c_str(), &info);
	}

	std::string SceneName(const std::string& a_sceneId)
	{
		// OStim's scene table is built at load and only read afterwards, so the web thread may look a name up
		if (!g_thread || a_sceneId.empty()) return {};
		TA::SceneSearchResult info{};
		return g_thread->GetSceneInfo(a_sceneId.c_str(), &info) ? Str(info.name) : std::string();
	}

	bool InAnyThread(RE::Actor* a_actor) { return g_thread && a_actor && g_thread->IsActorInAnyThread(a_actor->GetFormID()); }

	bool PlayerThreadRunning() { return g_active.load() || (g_thread && g_thread->IsThreadValid(g_thread->GetPlayerThreadID())); }

	std::vector<RE::Actor*> Actors()
	{
		std::vector<RE::Actor*> out;
		if (!g_thread || !g_active.load()) return out;
		TA::ActorData actors[8]{};
		const auto    n = g_thread->GetActors(g_threadId.load(), actors, 8);
		for (std::uint32_t i = 0; i < n; ++i)
			if (const auto a = RE::TESForm::LookupByID<RE::Actor>(actors[i].formID)) out.push_back(a);
		return out;
	}

	std::string CurrentScript() { return g_script; }

	std::string PlayingScript()
	{
		if (!g_active.load() || !Climax::CurrentThread(g_climaxThread)) return {};
		const auto script = g_storyLifetime.Playing(g_epoch.load());
		return script == g_script ? script : std::string();
	}

	void StoryStarted(const std::string& a_script, std::uint64_t a_epoch)
	{
		if (!g_active.load() || g_epoch.load() != a_epoch || g_script.empty() || g_script != a_script) return;
		if (g_storyLifetime.Begin(a_epoch, a_script, [] { return Climax::StoryPlaying(g_climaxThread, true); })) {
			g_playingRun = g_scriptRun;
			Scripts::SendRunStart(a_script, g_playingRun);
		}
	}

	void StoryEnded(const std::string& a_script, std::uint64_t a_epoch, const std::string& a_beat, bool a_completed)
	{
		if (!g_active.load() || g_epoch.load() != a_epoch) return;
		if (g_storyLifetime.EndFromPage(a_epoch, a_script, [] { return Climax::StoryPlaying(g_climaxThread, false); }))
			FinishStory(a_script, a_epoch, a_beat, a_completed);
	}

	bool CheckRequirements(const std::string& a_script, const json& a_list, json& a_result, std::string& a_err)
	{
		if (g_script.empty() || Scripts::CanonicalId(a_script) != g_script || !a_list.is_array()) {
			a_err = "requirements need the active story and a list";
			return false;
		}
		std::map<std::string, RE::Actor*> roles;
		for (const auto& [r, f] : g_roles) roles[r] = RE::TESForm::LookupByID<RE::Actor>(f);
		a_result = Scripts::CheckRequirements(a_script, a_list, roles);
		return true;
	}

	void Bind(std::int32_t a_thread, const std::string& a_script)
	{
		if (a_thread < 0) return;
		const auto id = static_cast<std::uint32_t>(a_thread);
		if (g_active.load() && g_threadId.load() == id) {
			// the start event came first: Decide picked the version of this story already
			if (g_script == a_script || (!g_script.empty() && Scripts::Story(g_script) == Scripts::Story(a_script))) return;
			const auto pick = Scripts::Choose(a_script, Actors(), false);
			if (!pick.why.empty()) {
				logger::warn("thread {}: script {} can't play with these actors ({})", id, a_script, pick.why);
				return;
			}
			SelectStory(pick.id);
			g_roles = FormIds(pick.roles);
			g_offers = json::array();
			logger::info("thread {} plays script {}", id, a_script);
			Push("script bound", true);
		} else {
			// the thread's start event has not come yet (OStim may still ask questions): the script rides on the thread's
			// metadata (osv:script=<id>), so there is nothing to keep here
			logger::debug("thread {}: script {} bound before its start (by its metadata)", id, a_script);
		}
	}

	bool SetPendingScript(const std::string& a_id, const std::string& a_questRun)
	{
		const auto script = Scripts::CanonicalId(a_id);
		if (!a_questRun.empty() && !Quests::CanStartRun(a_questRun, script)) return false;
		const bool sameRun = g_pendingOwn && g_pendingScript == script && g_pendingQuestRun == a_questRun;
		if (!g_pendingScript.empty() && !sameRun) {
			logger::warn("OStimVN.Start: script {} never started; replaced by {}", g_pendingScript, script);
			if (g_pendingQuestRun.empty()) Scripts::SendRunEnd(g_pendingScript, g_pendingRun, -1.0f);
			else Quests::FailRun(g_pendingQuestRun);
		}
		g_pendingOwn = true;
		g_pendingScript = script;
		if (!sameRun) {
			g_pendingRun = a_questRun;
			if (!script.empty() && g_pendingRun.empty()) g_pendingRun = Scripts::NewRunId();
		}
		g_pendingQuestRun = a_questRun;
		// the cast as StartScript bound it (OrderActors), checked against the actors OStim really starts (Decide)
		g_pendingRoles.clear();
		g_pendingActors.clear();
		if (const auto last = Scripts::LastPick(script)) {
			g_pendingRoles = FormIds(last->roles);
			for (const auto a : last->actors) g_pendingActors.push_back(a->GetFormID());
		}
		g_pendingStart = Scripts::StartScene(script);
		return true;
	}

	void ClearPendingScript(const std::string& a_questRun)
	{
		if (a_questRun != g_pendingQuestRun) return;
		g_pendingOwn = false;
		g_pendingScript.clear();
		g_pendingRun.clear();
		g_pendingQuestRun.clear();
		g_pendingRoles.clear();
		g_pendingActors.clear();
		g_pendingStart.clear();
	}

	// the page's Play button: a story id; the version that fits this thread's actors (in OStim's slot order) plays
	bool Play(const std::string& a_script, std::string& a_err)
	{
		if (!Ready(a_err)) return false;
		if (Scripts::Get(a_script).is_null()) {
			a_err = "no script '" + a_script + "'";
			return false;
		}
		if (Scripts::TestOnly(Scripts::Get(a_script))) {
			a_err = "script '" + a_script + "' is a dev test (OSVTest / OSVCall only)";
			return false;
		}
		const auto pick = Scripts::Choose(a_script, Actors(), false);
		if (!pick.why.empty()) {
			a_err = "script '" + a_script + "' can't play here: " + pick.why;
			return false;
		}
		if (g_script != pick.id) {
			SelectStory(pick.id);
			g_roles = FormIds(pick.roles);
			g_offers = json::array();
			logger::info("thread {} plays script {}", g_threadId.load(), pick.id);
			Push("script bound", true);
		}
		return true;
	}

	namespace
	{
		// "Skyrim.esm|0A1234" -> a placed reference, or null
		RE::TESObjectREFR* RefOf(const std::string& a_ref)
		{
			const auto bar = a_ref.find('|');
			const auto dh = RE::TESDataHandler::GetSingleton();
			if (bar == std::string::npos || !dh) return nullptr;
			try {
				const auto id = static_cast<RE::FormID>(std::stoul(a_ref.substr(bar + 1), nullptr, 16));
				const auto form = dh->LookupForm(id, a_ref.substr(0, bar));
				return form ? form->AsReference() : nullptr;
			} catch (...) {
				return nullptr;
			}
		}

		class StringCallback : public RE::BSScript::IStackCallbackFunctor
		{
		public:
			explicit StringCallback(std::function<void(bool, std::string)> a_then) :
				_then(std::move(a_then)) {}
			void operator()(RE::BSScript::Variable a_result) override
			{
				const bool  ok = a_result.IsString();
				std::string s = ok ? std::string(a_result.GetString()) : std::string();
				SKSE::GetTaskInterface()->AddTask([then = _then, ok, s = std::move(s)]() { then(ok, s); });
			}
			void SetObject(const RE::BSTSmartPointer<RE::BSScript::Object>&) override {}

		private:
			std::function<void(bool, std::string)> _then;
		};

		// the chain step under way: the next story waits for the thread to arrive in `wait` on the new furniture
		struct ChainStep
		{
			std::uint64_t seq = 0;      // bumps on every step, end and load: a late answer for an old one is dropped
			std::string   story;        // the next story (its version is picked again on arrival)
			std::string   run;
			std::string   fallback;     // played where they are when no furniture is near
			std::string   wait;         // the scene the thread moves to ("" = not waiting; "*" = any next scene)
			std::uint32_t thread = 0;
		};
		ChainStep g_chain;

		void ChainClear()
		{
			const auto seq = g_chain.seq + 1;
			g_chain = {};
			g_chain.seq = seq;
		}

		// the next story starts in the running thread (the page begins it from state.script)
		bool ChainBind(const std::string& a_story, const std::string& a_run, const char* a_how)
		{
			const auto pick = Scripts::Choose(a_story, Actors(), false);
			if (!pick.why.empty()) {
				logger::warn("chain: story {} can't play with these actors here ({})", a_story, pick.why);
				return false;
			}
			SelectStory(pick.id, a_run);
			g_roles = FormIds(pick.roles);
			g_offers = json::array();
			logger::info("chain: thread {} plays {} ({})", g_threadId.load(), pick.id, a_how);
			Push("chain", true);
			return true;
		}

		// no furniture near, or the next story can't play: the fallback story where they are, else the scene ends as usual
		void ChainFallback(const std::string& a_why)
		{
			const auto fallback = g_chain.fallback;
			const auto run = g_chain.run;
			ChainClear();
			if (!fallback.empty() && ChainBind(fallback, run, "the fallback")) return;
			logger::info("chain: {}; the scene ends", a_why);
			// Papyrus Debug.Notification (the corner message)
			if (const auto vm = RE::BSScript::Internal::VirtualMachine::GetSingleton()) {
				RE::BSTSmartPointer<RE::BSScript::IStackCallbackFunctor> none;
				const auto args = RE::MakeFunctionArguments(RE::BSFixedString(a_why));
				vm->DispatchStaticCall("Debug", "Notification", args, none);
			}
			std::string err;
			if (!Stop(err)) logger::warn("chain: stop failed: {}", err);
		}

		void ChainArrived(const char* a_how)
		{
			g_chain.wait.clear();
			if (!ChainBind(g_chain.story, g_chain.run, a_how)) ChainFallback("The next story can't play here");
			else ChainClear();
		}

		// a node change while a chain step waits: arrived when the thread is in the scene it moved to
		void ChainOnNode()
		{
			if (g_chain.wait.empty() || !g_thread) return;
			const auto now = Lower(Str(g_thread->GetCurrentSceneID(g_threadId.load())));
			if (g_chain.wait == "*" || now == Lower(g_chain.wait)) ChainArrived("on the new furniture");
		}
	}

	bool Chain(const std::string& a_script, const std::string& a_beat, std::string& a_err)
	{
		if (!Ready(a_err)) return false;
		const auto sc = Scripts::Get(a_script);
		const auto beats = sc.is_object() && sc.contains("beats") && sc["beats"].is_object() ? sc["beats"] : json::object();
		const auto beatId = Scripts::CanonicalBeat(a_script, a_beat);
		const auto beat = beats.contains(beatId) ? beats[beatId] : json();
		const auto then = beat.is_object() && beat.contains("then") && beat["then"].is_object() ? beat["then"] : json();
		if (then.is_null() || !then.value("story", std::string()).size()) {
			a_err = "beat " + a_beat + " of " + a_script + " has no `then`";
			return false;
		}
		ChainClear();
		const auto seq = g_chain.seq;
		const auto id = g_threadId.load();
		g_chain.story = then.value("story", std::string());
		g_chain.run = Scripts::NewRunId();
		g_chain.fallback = then.value("fallback", std::string());
		g_chain.thread = id;
		// the story that ended leaves the thread; the overlay shows no story until the next one starts
		SelectStory({});
		g_roles.clear();
		Push("chain", true);
		const auto pick = Scripts::Choose(g_chain.story, Actors(), false);
		if (!pick.why.empty()) {
			logger::warn("chain: {} -> {}: can't play with these actors ({})", a_script, g_chain.story, pick.why);
			ChainFallback("The next story can't play with them");
			return true;
		}
		// the furniture: then.furniture, else the next version's own setup.furniture; none: they stay where they are
		std::string type = then.value("furniture", std::string());
		if (type.empty())
			if (const auto f = Scripts::Setup(pick.id).value("furniture", json(false)); f.is_object() && f.contains("type") && f["type"].is_string())
				type = f["type"].get<std::string>();
		const auto ref = RefOf(then.value("ref", std::string()));
		const float radius = then.contains("radius") && then["radius"].is_number() ? then["radius"].get<float>() : 1500.0f;
		const auto setup = Scripts::Setup(pick.id);
		const bool undress = setup.contains("undress") && setup["undress"].is_boolean() && setup["undress"].get<bool>();
		const auto start = Scripts::StartScene(pick.id);
		logger::info("chain: {} -> {} ({}){}", a_script, pick.id, type.empty() ? "where they are" : "to a " + type + " within " + std::to_string(static_cast<int>(radius)),
			ref ? " (a given reference first)" : "");
		const auto vm = RE::BSScript::Internal::VirtualMachine::GetSingleton();
		RE::BSTSmartPointer<RE::BSScript::IStackCallbackFunctor> cb{ new StringCallback([seq, id, type](bool a_ok, const std::string& a_res) {
			if (g_chain.seq != seq || !g_active.load() || g_threadId.load() != id) return;   // the scene ended or a game loaded
			if (!a_ok) return ChainFallback("OStimVN.ChainMove failed (is Scripts/OStimVN.pex current?)");
			if (a_res.empty()) return ChainFallback("No " + type + " near: the scene ends here");
			if (a_res == "same") return ChainArrived("where they are");
			// OStim fades out, moves the thread and fades in (about 1.3 s); the node change says it arrived
			g_chain.wait = a_res;
			ChainOnNode();
			std::thread([seq]() {
				std::this_thread::sleep_for(std::chrono::seconds(10));
				SKSE::GetTaskInterface()->AddTask([seq]() {
					if (g_chain.seq == seq && !g_chain.wait.empty()) {
						logger::warn("chain: the thread did not arrive in {} within 10 s; the story starts anyway", g_chain.wait);
						ChainArrived("late");
					}
				});
			}).detach();
		}) };
		const auto args = RE::MakeFunctionArguments(static_cast<std::int32_t>(id), RE::BSFixedString(type), static_cast<RE::TESObjectREFR*>(ref), float(radius),
			RE::BSFixedString(start), bool(undress));
		if (!vm || !vm->DispatchStaticCall("OStimVN", "ChainMove", args, cb)) ChainFallback("OStimVN.ChainMove could not be called");
		return true;
	}

	void SetPendingTest(const std::string& a_name)
	{
		g_pendingTest = Scripts::CanonicalId(a_name);
		g_pendingTestRun = g_pendingTest.empty() ? std::string() : Scripts::NewRunId();
	}

	char SlotSex(RE::Actor* a_actor)
	{
		const auto base = a_actor ? a_actor->GetActorBase() : nullptr;
		if (!base || base->GetSex() != RE::SEX::kFemale) return 'M';   // OStim: a male is male, whatever else
		// OStim's MCM globals in OStim.esp (MCM/MCMTable.h): 0xE04 use SoS sex, 0xECC use TNG sex, 0xE48 futa uses male role
		const auto dh = RE::TESDataHandler::GetSingleton();
		const auto global = [dh](RE::FormID a_id) {
			const auto g = dh ? dh->LookupForm<RE::TESGlobal>(a_id, "OStim.esp") : nullptr;
			return g && g->value != 0.0f;
		};
		const auto faction = [dh](const char* a_plugin, RE::FormID a_id) { return dh ? dh->LookupForm<RE::TESFaction>(a_id, a_plugin) : nullptr; };
		const auto sos = faction("Schlongs of Skyrim.esp", 0x00AFF8);
		const auto tngOn = faction("TheNewGentleman.esp", 0xE00);
		// futaUseMaleRole(): SoS or TNG installed, and both settings on (OStim checks the SoS one for TNG too)
		if (!(sos || tngOn) || !global(0xE04) || !global(0xE48)) return 'F';
		bool schlong = false;
		bool known = false;
		// the running player thread: OStim's own answer (Compatibility::CompatibilityTable::hasSchlong, actor properties included)
		if (g_thread && g_active.load()) {
			TA::ActorData actors[8]{};
			const auto    n = g_thread->GetActors(g_threadId.load(), actors, 8);
			for (std::uint32_t i = 0; i < n && !known; ++i)
				if (actors[i].formID == a_actor->GetFormID()) schlong = actors[i].hasSchlong, known = true;
		}
		if (!known) {
			// CompatibilityTable::hasSchlong, mirrored (without OStim's actor-property sex overrides)
			if (sos && global(0xE04)) {
				schlong = a_actor->IsInFaction(sos);
				static constexpr std::pair<const char*, RE::FormID> kNoSchlong[] = {
					{ "SOS - No Futanari Schlong - Addon.esp", 0xD63 }, { "SOS - No Futanari Schlong - Addon ESL.esp", 0x801 },
					{ "SOS - Pubic Hair for Females Addon.esp", 0x836 }, { "SOS - Pubic Hair for Females Addon.esp", 0x87D },
					{ "SOS - Pubic Hair for Females Addon.esp", 0x8C4 }, { "SOS - Pubic Hair for Females Addon.esp", 0x954 },
					{ "SOS - Pubic Hair for Females Addon.esp", 0x959 }, { "SOS - Pubic Hair for Females Addon.esp", 0x9A1 },
					{ "SOS - Pubic Hair for Females Addon.esp", 0x9EA }, { "SOS - Pubic Hair for Females Addon.esp", 0xA1F },
					{ "SOS - Pubic Hair for Females Addon.esp", 0xA20 }, { "SOS - Pubic Hair for Females Addon.esp", 0xA63 },
					{ "SOS - Pubic Hair for Females Addon.esp", 0xAA0 }, { "SOS - Pubic Hair for Females Addon.esp", 0xD63 },
					{ "SOS - Female Pubics.esp", 0x802 }, { "SOS - Female Pubics.esp", 0x849 }, { "SOS - Female Pubics.esp", 0x890 },
					{ "SOS - Female Pubics.esp", 0x8D7 }, { "SOS - Female Pubics.esp", 0x91E }, { "SOS - Female Pubics.esp", 0x965 },
					{ "SOS - Female Pubics.esp", 0x9AC }, { "SOS - Female Pubics.esp", 0x9F3 }, { "SOS - Female Pubics.esp", 0xA3A },
					{ "SOS - Female Pubics.esp", 0xA83 }, { "SOS - Female Pubics.esp", 0xB02 }, { "SOS - Female Pubics.esp", 0xD63 },
				};
				for (const auto& [plugin, id] : kNoSchlong)
					if (const auto f = faction(plugin, id); schlong && f && a_actor->IsInFaction(f)) schlong = false;
			} else if (tngOn && global(0xECC)) {
				schlong = a_actor->IsInFaction(tngOn);
			}
		}
		return schlong ? 'B' : 'F';
	}

	void OnPreLoad()
	{
		Scripts::CaptureDroppedRun(g_storyLifetime.Playing(g_epoch.load()), g_playingRun);
		Scripts::CaptureDroppedRun(g_script, g_scriptRun);
		Scripts::CaptureDroppedRun(g_pendingScript, g_pendingRun);
		Scripts::CaptureDroppedRun(g_pendingTest, g_pendingTestRun);
		Scripts::CaptureDroppedRun(g_chain.story, g_chain.run);
		g_climaxThread = Climax::ThreadBoundary();
		g_storyLifetime = {};
		g_playingRun.clear();
		ChainClear();
		Camera::SceneEnd();
		g_test.clear();
		g_pendingTest.clear();
		g_pendingTestRun.clear();
		SelectStory({});
		g_pendingScript.clear();
		g_pendingRun.clear();
		g_pendingQuestRun.clear();
		g_startQuestRun.clear();
		g_pendingOwn = false;
		g_pendingRoles.clear();
		g_pendingActors.clear();
		g_pendingStart.clear();
		g_roles.clear();
		g_owned = false;
		++g_startSeq;
		g_offers = json::array();
		if (View::Shown()) View::Send(R"({"type":"reset","data":{}})");   // the page drops its story without an end event
		if (g_active.exchange(false)) ++g_epoch;
		View::Hide("load");
	}
}
