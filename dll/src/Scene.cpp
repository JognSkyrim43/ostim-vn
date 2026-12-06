// OStim NG mod API: the player's thread (id 0), its current scene, navigation options, speed, auto mode, stop.
// OStim VN acts only on player threads started through its API (OStimVN.Start / StartScript, OSVTest, OSVCall): those
// are "owned". Any other player thread is ignored (no overlay, no story) unless OStimVN.ini says Show = all.
// A player thread is ours only when its own `osv:run=<id>` tag matches the pending request. OStim's C++ mod API
// can't read thread metadata, so at the start event we ask OStim's Papyrus OThread.GetMetadata(thread).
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
		constexpr const char* kMetaRun = "osv:run=";
		constexpr const char* kMetaTest = "osv:test";      // ... as a dev test (OSVTest)

		TA::IThreadInterface* g_thread = nullptr;
		SA::ISceneInterface*  g_scene = nullptr;
		std::atomic<bool>     g_active{ false };
		std::atomic<std::uint32_t> g_threadId{ 0 };
		std::atomic<std::uint64_t> g_epoch{ 0 };   // bumps on every start / end, so a stale poller stops
		std::uint64_t         g_climaxThread = 0;    // generation from OStim's player-thread start callback
		std::string           g_lastSent;            // last state JSON sent (game thread only)
		std::string           g_test;                // the running thread is this dev test ("" = none; game thread only)
		std::string           g_script;              // the script the page plays in the running thread ("" = none; game thread only)
		std::string           g_scriptRun;           // selected for the page, cleared when its run ends
		std::string           g_playingRun;          // the Director has started this run
		StoryLifetime         g_storyLifetime;
		json                  g_offers = json::array();   // scripts with trigger "manual" the player may start (game thread only)
		std::string           g_pendingScript;       // OStimVN.Start asked OStim to play this script
		std::string           g_pendingRun;          // the request's ID ("" = no pending request)
		std::string           g_pendingQuestRun;     // request made just before the builder starts
		std::uint64_t         g_startSeq = 0;        // bumps on every start / end event: a late metadata answer for an old one is dropped
		bool                  g_owned = false;       // the running player thread was started through OStim VN
		std::map<std::string, std::uint32_t> g_roles;          // the cast bound to the thread's actors: role -> FormID (state.roles)
		std::map<std::string, std::uint32_t> g_pendingRoles;   // ... as OStimVN.StartScript bound it (Scripts::LastPick), for the pending script
		std::vector<std::uint32_t>           g_pendingActors;  // ... and the actors it ordered
		std::string           g_pendingStart;        // the scene the pending script starts in (a warning when OStim drops it)
		// watch stories: the thread holds only NPCs and the player watches (BindWatch, docs/api.md section 12)
		bool                  g_watch = false;       // the running thread is a watch thread (game thread only)
		std::atomic<std::uint32_t> g_watchThread{ 0 };   // its id for the mod-event sink (any thread); 0 = none
		std::string           g_watchRun;            // its osv:run id
		std::string           g_watchScene;          // NPC thread's node, from OThread.GetScene and scenechanged events
		std::uint64_t         g_watchNodeRevision = 0;
		bool                  g_watchReadPending = false;
		std::string           g_watchEndBeat;        // the page is on this end beat of the watch story ("" = not on one)
		RE::FormID            g_pendingWatchCell = 0;
		RE::FormID            g_watchCell = 0;
		RE::NiPoint3          g_watchCenter;
		json                  g_watchFinale;        // last live state if the installed OStim can end the watch on climax
		bool                  g_watchReading = false;
		struct WatchActorPose
		{
			RE::FormID actor;
			RE::FormID cell;
			RE::NiPoint3 before;
			RE::NiPoint3 angle;
			RE::NiPoint3 inScene;
		};
		std::vector<WatchActorPose> g_pendingWatchPoses;
		std::vector<WatchActorPose> g_watchPoses;
		std::vector<WatchActorPose> g_loadedWatchPoses;
		struct JoinState { bool on = false; std::string run; std::uint64_t epoch = 0; };
		JoinState             g_join;                // a join is under way: the player's thread that starts next carries the next story
		void WatchTick();
		void AbandonWatch(const char* a_why);
		void ClearWatch();
		void Notify(const std::string& a_text);
		OStimAPI::Plugin::ThreadInterface* g_threads = nullptr;   // OStim's plugin interface "Threads" (setStartingNodeSafe), or null

		std::map<std::string, std::uint32_t> FormIds(const std::map<std::string, RE::Actor*>& a_roles)
		{
			std::map<std::string, std::uint32_t> out;
			for (const auto& [r, a] : a_roles)
				if (a) out[r] = a->GetFormID();
			return out;
		}

		std::string Str(const char* a_s) { return a_s ? std::string(a_s) : std::string(); }

		RE::FormID CellId(const RE::TESObjectREFR* a_ref)
		{
			const auto cell = a_ref ? a_ref->GetParentCell() : nullptr;
			return cell ? cell->GetFormID() : 0;
		}

		void CaptureWatchPoses()
		{
			g_pendingWatchPoses.clear();
			if (!g_pendingWatchCell) return;
			const auto cell = RE::TESForm::LookupByID<RE::TESObjectCELL>(g_pendingWatchCell);
			if (!cell) return;
			// Start(builder, id) does not expose the builder's cast before OStim aligns it. Snapshot eligible
			// local references without consulting LastPick; Decide retains only the actors in the new thread.
			cell->ForEachReference([](RE::TESObjectREFR* a_ref) {
				if (const auto actor = a_ref->As<RE::Actor>(); actor && !actor->IsPlayerRef() && actor->Is3DLoaded()) {
					g_pendingWatchPoses.push_back({ actor->GetFormID(), g_pendingWatchCell, actor->GetPosition(), actor->GetAngle(), {} });
				}
				return RE::BSContainer::ForEachResult::kContinue;
			});
		}

		void ReportFailedStart(const std::string& a_script, const std::string& a_run, const std::string& a_questRun)
		{
			if (a_questRun.empty()) Scripts::SendRunEnd(a_script, a_run, -1.0f);
			else Quests::FailRun(a_questRun, a_script);
		}

		std::string CurrentScene(std::uint32_t a_id)
		{
			if (g_watch) return g_watchScene;
			return Str(g_thread ? g_thread->GetCurrentSceneID(a_id) : nullptr);
		}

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
							if (g_join.on && !g_watch) return;
							if (g_watch) {
								WatchTick();   // the backstop for a missed end event, and the distance
								if (g_epoch.load() != a_epoch || !g_active.load()) return;
							}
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

		void ReadWatchScene(std::uint32_t a_id, std::function<void(bool, std::string)> a_then)
		{
			const auto vm = RE::BSScript::Internal::VirtualMachine::GetSingleton();
			RE::BSTSmartPointer<RE::BSScript::IStackCallbackFunctor> cb{ new StringCallback(a_then) };
			const auto args = RE::MakeFunctionArguments(static_cast<std::int32_t>(a_id));
			if (!vm || !vm->DispatchStaticCall("OThread", "GetScene", args, cb)) a_then(false, {});
		}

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

		void Decide(std::uint32_t a_id, bool a_metaOk, const std::vector<std::string>& a_meta, std::string a_watchScene = {});
		void ChainOnNode();   // the chain step (Chain, below)
		void ChainClear();

		// the start event: ask OStim for the thread's metadata, decide when it answers
		void OnStart(std::uint32_t a_id, std::uint64_t a_climaxThread)
		{
			if (a_climaxThread <= g_climaxThread) return;
			g_climaxThread = a_climaxThread;
			if (!Climax::CurrentThread(a_climaxThread)) return;
			if (g_watch) AbandonWatch("a scene of the player started");
			const auto seq = ++g_startSeq;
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
				logger::warn("scene start (thread {}): OThread.GetMetadata could not be called (OStim's scripts?)", a_id);
				then(false, {});
			}
		}

		void Decide(std::uint32_t a_id, bool a_metaOk, const std::vector<std::string>& a_meta, std::string a_watchScene)
		{
			const bool watch = !a_watchScene.empty();
			g_threadId = a_id;
			g_active = true;
			const auto epoch = ++g_epoch;
			g_lastSent.clear();
			g_test.clear();
			// Only the ID from this thread's metadata can claim a pending request.
			bool test = false;
			std::string request;
			if (a_metaOk) {
				for (const auto& m : a_meta) {
					const auto key = FoldId(m);
					if (key == kMetaTest) test = true;
					else if (key.starts_with(kMetaRun)) request = key.substr(std::strlen(kMetaRun));
				}
			}
			const bool apiStart = !request.empty() && request == g_pendingRun;
			const bool retiredRequest = !request.empty() && !apiStart;
			// the player's thread after a join (OStim's MigrateThread keeps the thread's metadata): its story is the watch's join story
			const bool joinStart = apiStart && !watch && g_join.on && request == g_join.run;
			if (joinStart) g_join = {};
			if (watch && !apiStart) {
				logger::warn("watch start (thread {}): run '{}' is no longer pending; ignored", a_id, request);
				g_active = false;
				return;
			}
			const auto script = apiStart ? g_pendingScript : std::string();
			const auto questRun = apiStart ? g_pendingQuestRun : std::string();
			const auto pendingRoles = apiStart ? g_pendingRoles : decltype(g_pendingRoles){};
			const auto pendingActors = apiStart ? g_pendingActors : decltype(g_pendingActors){};
			const auto pendingStart = apiStart ? g_pendingStart : std::string();
			g_watchCell = watch ? g_pendingWatchCell : 0;
			if (watch) g_watchPoses = std::move(g_pendingWatchPoses);
			if (apiStart) ClearPendingScript(request);
			g_roles.clear();
			g_owned = apiStart;
			g_watch = watch;
			g_watchScene = std::move(a_watchScene);
			g_watchThread = watch ? a_id : 0u;
			g_watchRun = watch ? request : std::string();
			g_watchEndBeat.clear();
			if (apiStart && test) g_test = script;
			SelectStory(script, script.empty() ? std::string() : (joinStart ? Scripts::NewRunId() : request));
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
			if (watch) {
				std::erase_if(g_watchPoses, [&](const auto& pose) {
					return std::ranges::none_of(actors, [&](const RE::Actor* actor) { return actor->GetFormID() == pose.actor; });
				});
			}
			const auto sceneNow = CurrentScene(a_id);
			// OStim starts in the given scene only when the actors, in the order given, fulfil it (ThreadStarter.cpp);
			// otherwise it sorts them, may ask questions, and picks a random scene
			if (watch && !pendingStart.empty() && Lower(sceneNow) != Lower(pendingStart))
				logger::debug("watch start (thread {}): current scene {}, requested {}", a_id, sceneNow, pendingStart);
			else if (apiStart && !pendingStart.empty() && Lower(sceneNow) != Lower(pendingStart))
				logger::warn("scene start (thread {}): OStim did not start in {} but in {}: the actors in that order don't fulfil it (their actor types, sexes or "
							 "requirements), so OStim dropped it and ordered the actors itself", a_id, pendingStart, sceneNow);
			// a bound story is checked again with the actors OStim really started (it may have changed their order or set). A
			// story id (OStimVN.Start(builder, storyId)) plays the version that fits them. The cast as StartScript bound it
			// is kept when the actors are the same (a role keeps its actor); else it is bound on OStim's order.
			if (!g_script.empty() && g_test.empty()) {
				std::map<std::string, RE::Actor*> given;
				const bool sameCast = apiStart && pendingActors.size() == actors.size() && std::ranges::all_of(actors, [&](RE::Actor* a) {
					return std::ranges::find(pendingActors, a->GetFormID()) != pendingActors.end();
				});
				if (sameCast)
					for (const auto& [r, f] : pendingRoles)
						if (const auto a = RE::TESForm::LookupByID<RE::Actor>(f)) given[r] = a;
				const auto roles = given.empty() ? nullptr : &given;
				Scripts::Pick pick;
				if (joinStart && !sameCast) pick.why = "cast";
				else if (joinStart) pick = Scripts::CheckJoinVersion(g_script, actors, roles);
				else pick = Scripts::Choose(g_script, actors, false, roles);
				// a watch story plays only in an NPC thread, a story with the player only in the player's
				if (pick.why.empty() && Scripts::IsWatch(pick.id) != watch) pick.why = watch ? "not-watch" : "watch";
				if (!pick.why.empty()) {
					logger::warn("scene start (thread {}): script {} can't play with these actors ({}); the scene runs without it", a_id, g_script, pick.why);
					ReportFailedStart(g_script, g_scriptRun, questRun);
					if (joinStart) Notify("The next story can't play with these positions.");
					SelectStory({});
				} else {
					if (pick.id != g_script) logger::info("scene start (thread {}): story {} plays its version {}", a_id, g_script, pick.id);
					g_script = pick.id;
					g_roles = FormIds(pick.roles);
				}
			} else if (!g_script.empty()) {
				g_roles = FormIds(Scripts::Roles(g_script, actors));   // a dev test: bound on OStim's order
			}
			if (watch && !g_script.empty() && (!GetSettings().enabled || !View::Ready())) {
				logger::info("watch start (thread {}): the overlay is {}", a_id, GetSettings().enabled ? "unavailable" : "disabled");
				ReportFailedStart(g_script, g_scriptRun, questRun);
				SelectStory({});
			}
			if (!g_script.empty() && Quests::BindRun(questRun, epoch, g_script))
				g_scriptRun = questRun;
			if (g_script.empty() && g_thread && !retiredRequest && !watch && !joinStart) {
				const auto pick = Scripts::AutoFor(sceneNow, actors);
				SelectStory(pick.id);
				g_roles = FormIds(pick.roles);
			}
			if (watch && g_script.empty()) {
				// no story for this NPC thread: nothing to watch. OStim VN's long timer would keep it for hours: stop it
				logger::warn("watch start (thread {}): no story plays; the NPC scene is stopped", a_id);
				g_active = false;
				ClearWatch();
				if (g_scene) g_scene->StopScene(kPlugin, a_id);
				return;
			}
			g_offers = g_script.empty() ? Scripts::Offers(Actors()) : json::array();
			logger::info("scene start (thread {}, {}){}{}{}", a_id, sceneNow, g_owned ? "" : " - not OStim VN's (Show=all)",
				g_test.empty() ? "" : " - test " + g_test, g_script.empty() ? "" : " - script " + g_script);
			if (!GetSettings().enabled) {
				logger::info("OStimVN.ini Enabled = 0: overlay stays hidden");
				return;
			}
			if (watch) {
				// The watch guards this thread while the player reads. Stall natural climaxes until the watcher leaves.
				Climax::SetWatchThread(a_id);
				if (!actors.empty()) g_watchCenter = actors.front()->GetPosition();
				json stall = json::array();
				for (const auto a : actors) stall.push_back({ { "formId", a->GetFormID() }, { "act", "stall" } });
				std::string err;
				if (!ActorOps(stall, err)) logger::warn("watch start (thread {}): holding the climax: {}", a_id, err);
			}
			View::Show("scene start");
			View::Send(json{ { "type", "start" }, { "data", State() } }.dump());
			g_lastSent = State().dump();
			Poll(epoch);
			if (watch) Camera::WatchBegin(a_id);   // the camera a player's scene gets: Cinematic OStim Camera, or OStim's own scene mode
			else if (joinStart) {
				RE::Actor* partner = nullptr;
				for (const auto a : actors)
					if (a != RE::PlayerCharacter::GetSingleton()) { partner = a; break; }
				Camera::AfterJoin(partner);   // the cinematic camera that filmed the watch films the player's scene too
			}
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
			if (g_threadId.load() != a_id || !g_active.exchange(false)) return;
			ChainClear();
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

		// ------------------------------------------------------------ watch stories (an NPC-only thread, the player watches)

		void ClearWatch()
		{
			Climax::SetWatchThread(0);
			g_watch = false;
			g_watchThread = 0;
			g_watchRun.clear();
			g_watchScene.clear();
			g_watchReadPending = false;
			g_watchEndBeat.clear();
			g_watchCell = 0;
			g_watchReading = false;
			g_watchFinale = nullptr;
			g_watchPoses.clear();
		}

		void Notify(const std::string& a_text)
		{
			if (const auto vm = RE::BSScript::Internal::VirtualMachine::GetSingleton()) {
				RE::BSTSmartPointer<RE::BSScript::IStackCallbackFunctor> none;
				const auto args = RE::MakeFunctionArguments(RE::BSFixedString(a_text));
				vm->DispatchStaticCall("Debug", "Notification", args, none);
			}
		}

		// Close the story and release its camera. a_release lets the NPC thread continue on its own.
		void TeardownWatch(const char* a_why, bool a_completed, bool a_release, bool a_linger = true)
		{
			if (!g_watch || !g_active.load()) return;
			const auto id = g_threadId.load();
			Climax::SetWatchThread(0);
			if (a_release && !g_watchReading && g_thread && g_thread->IsThreadValid(id)) {
				json permit = json::array();
				for (const auto a : Actors()) permit.push_back({ { "formId", a->GetFormID() }, { "act", "permit" } });
				std::string err;
				if (!ActorOps(permit, err)) logger::warn("watch end (thread {}): releasing the climax: {}", id, err);
				if (g_scene) g_scene->SetAutoMode(kPlugin, id, true);
			}
			ChainClear();
			const auto closingEpoch = g_epoch.load();
			const auto beat = g_watchEndBeat;
			if (const auto script = g_storyLifetime.EndFromThread(closingEpoch); !script.empty())
				FinishStory(script, closingEpoch, beat, a_completed);
			Quests::AbortBoundRun(closingEpoch);
			g_active = false;
			const bool playerScene = g_thread && g_thread->IsThreadValid(g_thread->GetPlayerThreadID());
			if (!playerScene) g_climaxThread = Climax::ThreadBoundary();   // preserve the player scene's generation on handoff
			++g_startSeq;
			++g_epoch;
			Camera::WatchEnd(a_why, playerScene ? Camera::WatchExit::PlayerScene : Camera::WatchExit::Restore);
			logger::info("watch end (thread {}): {}", id, a_why);
			ClearWatch();
			g_test.clear();
			SelectStory({});
			g_roles.clear();
			g_owned = false;
			g_offers = json::array();
			View::Send(json{ { "type", "end" }, { "data", { { "completed", a_completed } } } }.dump());
			View::SetCursor(false, "watch end");
			if (!a_linger) {
				View::Hide("watch end");
				return;
			}
			const auto epoch = g_epoch.load();
			std::thread([epoch]() {
				std::this_thread::sleep_for(std::chrono::milliseconds(kEndLingerMs));
				SKSE::GetTaskInterface()->AddTask([epoch]() {
					if (g_epoch.load() == epoch && !g_active.load()) View::Hide("watch end");
				});
			}).detach();
		}

		void AbandonWatch(const char* a_why) { TeardownWatch(a_why, false, true, false); }

		bool WatchCellChanged()
		{
			return g_watchCell && CellId(RE::PlayerCharacter::GetSingleton()) != g_watchCell;
		}

		void WatchLostSight(const char* a_why, bool a_release)
		{
			Notify("You've lost sight of them.");
			TeardownWatch(a_why, false, a_release, false);
		}

		void WatchThreadEnded(const char* a_why)
		{
			if (g_thread && g_thread->IsThreadValid(g_thread->GetPlayerThreadID())) return AbandonWatch("a scene of the player started");
			if (WatchCellChanged()) return WatchLostSight("the watcher left the cell", false);
			if (!g_watchEndBeat.empty() && g_watchFinale.is_object()) {
				g_watchReading = true;
				g_watchThread = 0;
				Camera::WatchEnd(a_why);
				logger::info("watch finale: the NPC scene ended; waiting for the last line to be read");
				Push("watch finale", true);
				return;
			}
			TeardownWatch(a_why, !g_watchEndBeat.empty(), false);
		}

		void WatchNode(std::string a_scene)
		{
			if (a_scene.empty() || a_scene == g_watchScene) return;
			g_watchScene = std::move(a_scene);
			const auto state = State();
			if (View::Shown()) View::Send(json{ { "type", "node" }, { "data", state } }.dump());
			g_lastSent = state.dump();
			ChainOnNode();
		}

		void FailJoin(const std::string& a_run, const char* a_reason)
		{
			if (!g_join.on || g_join.run != a_run) return;
			const auto epoch = g_join.epoch;
			g_join = {};
			ClearPendingScript(a_run);
			logger::warn("join: {}", a_reason);
			if (g_epoch.load() != epoch) return;

			const bool stillWatching = g_watch && g_watchRun == a_run && g_active.load();
			const bool canContinue = stillWatching && g_thread && g_thread->IsThreadValid(g_threadId.load());
			Notify(canContinue ? "You can't join this scene. They'll carry on." : "You can't join this scene.");
			if (stillWatching) {
				TeardownWatch("the join failed", true, canContinue, false);
				return;
			}
			if (!g_active.exchange(false)) return;
			++g_epoch;
			ChainClear();
			Quests::AbortBoundRun(epoch);
			Camera::WatchEnd("join failed");
			SelectStory({});
			g_test.clear();
			g_roles.clear();
			g_owned = false;
			g_offers = json::array();
			View::Send(R"({"type":"end","data":{}})");
			View::SetCursor(false, "join failed");
			View::Hide("join failed");
		}

		// Recover missed node/end events and check the distance the player may watch from.
		void WatchTick()
		{
			if (WatchCellChanged()) return WatchLostSight("the watcher left the cell", true);
			const auto id = g_threadId.load();
			const auto pc = RE::PlayerCharacter::GetSingleton();
			const float limit = static_cast<float>(GetSettings().watchDistance);
			if (g_watchReading) {
				if (pc && pc->GetPosition().GetDistance(g_watchCenter) > limit) WatchLostSight("the watcher walked away", false);
				return;
			}
			if (!g_thread || !g_thread->IsThreadValid(id)) return WatchThreadEnded("the NPC scene is gone");
			if (!g_watchReadPending) {
				g_watchReadPending = true;
				const auto epoch = g_epoch.load();
				const auto revision = g_watchNodeRevision;
				ReadWatchScene(id, [epoch, revision](bool a_ok, std::string a_scene) {
					if (g_epoch.load() != epoch || !g_watch) return;
					g_watchReadPending = false;
					if (a_ok && g_watchNodeRevision == revision) WatchNode(std::move(a_scene));
				});
			}
			const auto actors = Actors();
			if (!pc || actors.empty()) return;
			g_watchCenter = actors.front()->GetPosition();
			const auto  here = pc->GetPosition();
			float       nearest = 1e12f;
			for (const auto a : actors) nearest = std::min(nearest, here.GetDistance(a->GetPosition()));
			if (nearest > limit) WatchLostSight("the watcher walked away", true);
		}

		class WatchSink : public RE::BSTEventSink<SKSE::ModCallbackEvent>
		{
		public:
			RE::BSEventNotifyControl ProcessEvent(const SKSE::ModCallbackEvent* a_event, RE::BSTEventSource<SKSE::ModCallbackEvent>*) override
			{
				// OStim's mod events fire for every thread (the C++ ModAPI callbacks only for the player's): queue, call nothing back
				if (!a_event) return RE::BSEventNotifyControl::kContinue;
				const auto thread = static_cast<std::uint32_t>(a_event->numArg);
				const auto epoch = g_epoch.load();
				const auto watched = g_watchThread.load();
				if (!watched || thread != watched) return RE::BSEventNotifyControl::kContinue;
				const bool node = a_event->eventName == "ostim_thread_scenechanged";
				const bool end = a_event->eventName == "ostim_thread_end";
				if (!node && !end) return RE::BSEventNotifyControl::kContinue;
				SKSE::GetTaskInterface()->AddTask([node, thread, epoch, scene = node ? Str(a_event->strArg.c_str()) : std::string()]() {
					if (!g_watch || g_watchThread.load() != thread || g_epoch.load() != epoch || !g_active.load()) return;
					if (node) {
						++g_watchNodeRevision;
						WatchNode(scene);
					} else {
						WatchThreadEnded("the NPC scene ended");
					}
				});
				return RE::BSEventNotifyControl::kContinue;
			}
		};

		void FailWatchStart(std::uint32_t a_id, const std::string& a_run)
		{
			const auto script = g_pendingScript;
			const auto quest = g_pendingQuestRun;
			ClearPendingScript(a_run);
			ReportFailedStart(script, a_run, quest);
			if (g_scene && g_thread && g_thread->IsThreadValid(a_id)) g_scene->StopScene(kPlugin, a_id);
		}

		// OStim's NPC builder returns only after the thread has started. GetScene still needs a Papyrus round trip.
		void TryBindWatch(std::uint32_t a_id, const std::string& a_run, std::optional<std::string> a_scene = std::nullopt)
		{
			if (!g_thread) return;
			if (a_run.empty() || a_run != g_pendingRun) {
				logger::warn("watch bind (thread {}): run '{}' is not pending; ignored", a_id, a_run);
				return;
			}
			if (g_watch || g_active.load() || g_thread->IsThreadValid(g_thread->GetPlayerThreadID())) {
				logger::warn("watch bind (thread {}): another scene is running; the NPC scene is stopped", a_id);
				return FailWatchStart(a_id, a_run);
			}
			if (!g_thread->IsThreadValid(a_id) || (g_pendingWatchCell &&
				CellId(RE::PlayerCharacter::GetSingleton()) != g_pendingWatchCell)) {
				logger::info("watch bind (thread {}): the NPC scene ended or the watcher left the cell during start", a_id);
				Notify("You've lost sight of them.");
				return FailWatchStart(a_id, a_run);
			}
			if (!a_scene) {
				if (g_scene) g_scene->SetAutoMode(kPlugin, a_id, false);
				ReadWatchScene(a_id, [a_id, a_run](bool a_ok, std::string a_node) {
					TryBindWatch(a_id, a_run, a_ok ? std::move(a_node) : std::string());
				});
				return;
			}
			if (a_scene->empty()) {
				logger::warn("watch bind (thread {}): OStim returned no scene", a_id);
				Notify("The watch scene couldn't start.");
				return FailWatchStart(a_id, a_run);
			}
			g_climaxThread = Climax::ThreadBoundary();
			++g_startSeq;
			Decide(a_id, true, { std::string(kMetaRun) + a_run }, std::move(*a_scene));
		}

		void OnThreadEvent(TA::ThreadEvent a_type, std::uint32_t a_id, void*)
		{
			// OStim's callback mutex is held here: queue the work, call nothing back into OStim
			const auto climaxThread = a_type == TA::ThreadEvent::ThreadStarted || a_type == TA::ThreadEvent::ThreadEnded
				? Climax::ThreadBoundary() : 0;
			SKSE::GetTaskInterface()->AddTask([a_type, a_id, climaxThread]() {
				switch (a_type) {
				case TA::ThreadEvent::ThreadStarted: OnStart(a_id, climaxThread); break;
				case TA::ThreadEvent::ThreadEnded:
					// OStim restores its saved camera settings before notifying ThreadEnded. That snapshot can contain
					// the watch's values. An unrelated player scene may have no overlay, so restore outside OnEnd's guards.
					if (g_thread && a_id == g_thread->GetPlayerThreadID()) {
						Camera::RestoreAfterPlayerScene([a_id, climaxThread]() {
							return Climax::CurrentThread(climaxThread) && !g_thread->IsThreadValid(a_id);
						});
					}
					OnEnd(a_id, climaxThread);
					break;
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
			if (g_watchReading || !g_active.load() || !g_thread->IsThreadValid(g_threadId.load())) {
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
		static WatchSink watchSink;
		if (const auto src = SKSE::GetModCallbackEventSource()) src->AddEventSink(&watchSink);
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
	std::uint64_t Epoch() { return g_epoch.load(); }

	json State()
	{
		if (g_watchReading || (g_watch && g_watchFinale.is_object() && g_thread && !g_thread->IsThreadValid(g_threadId.load()))) {
			auto state = g_watchFinale;
			state["cursor"] = View::CursorOn();
			return state;
		}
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
		s["watch"] = g_watch;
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
		const auto scene = CurrentScene(id);
		s["sceneId"] = scene;
		s["name"] = Str(g_thread->GetCurrentNodeName(id));
		s["speed"] = g_thread->GetCurrentSpeed(id);
		s["maxSpeed"] = g_thread->GetMaxSpeed(id);
		s["auto"] = g_thread->IsAutoMode(id);
		s["transition"] = g_watch ? Scenes::IsTransition(scene) : g_thread->IsTransition(id);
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

		if (g_watch) {
			// an NPC thread has no player UI: the moves come from OStim VN's own scene index
			s["options"] = Scenes::Moves(scene);
			s["camera"] = Camera::WatchState();
			return s;
		}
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
		if (const auto furniture = Scenes::FurnitureOf(a_sceneId)) {
			const auto cur = CurrentScene(g_threadId.load());
			if (const auto have = Scenes::FurnitureOf(cur); have && !Scenes::FurnitureChildOf(*have, *furniture) && !Scenes::FurnitureChildOf(*furniture, *have)) {
				a_err = "scene " + a_sceneId + (furniture->empty() ? " is for no furniture" : " is for a " + *furniture) + ", the running scene " +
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
				if (sent && g_watch && !g_watchEndBeat.empty() && !Climax::WatchSupported()) {
					g_watchFinale = State();
					g_watchFinale.update({ { "active", true }, { "finaleReading", true }, { "camera", "none" },
						{ "auto", false }, { "sequence", false }, { "speed", 0 }, { "maxSpeed", 0 } });
				}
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
		const auto scene = CurrentScene(id);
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
		if (Watching() && (g_watchReading || (g_thread && !g_thread->IsThreadValid(g_threadId.load())))) {
			TeardownWatch("the watcher finished reading", true, false);
			return true;
		}
		if (!Ready(a_err)) return false;
		if (!g_scene) {
			a_err = "OStim scene API missing";
			return false;
		}
		if (g_scene->StopScene(kPlugin, g_threadId.load()) != SA::APIResult::OK) {
			a_err = "OStim refused to stop";
			return false;
		}
		if (g_watch) g_watchFinale = nullptr;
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
		if (g_storyLifetime.EndFromPage(a_epoch, a_script, [] { return Climax::StoryPlaying(g_climaxThread, false); })) {
			if (g_watch && !g_watchReading) g_watchFinale = nullptr;
			FinishStory(a_script, a_epoch, a_beat, a_completed);
		}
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

	std::string SetPendingScript(const std::string& a_id, const std::string& a_questRun)
	{
		const auto script = Scripts::CanonicalId(a_id);
		if (!a_questRun.empty() && (!Quests::CanStartRun(a_questRun, script) || a_questRun == g_pendingRun)) return {};
		const auto run = a_questRun.empty() ? Scripts::NewRunId() : a_questRun;
		if (!g_pendingScript.empty()) {
			logger::warn("OStimVN.Start: script {} never started; replaced by {}", g_pendingScript, script);
			if (g_pendingQuestRun.empty())
				Scripts::SendRunEnd(g_pendingScript, g_pendingRun, -1.0f, g_pendingScript != script || !a_questRun.empty());
			else Quests::FailRun(g_pendingQuestRun);
		}
		g_pendingScript = script;
		g_pendingRun = run;
		g_pendingQuestRun = a_questRun;
		// the cast as StartScript bound it (OrderActors), checked against the actors OStim really starts (Decide)
		g_pendingRoles.clear();
		g_pendingActors.clear();
		if (const auto last = Scripts::LastPick(script)) {
			g_pendingRoles = FormIds(last->roles);
			for (const auto a : last->actors) g_pendingActors.push_back(a->GetFormID());
		}
		g_pendingStart = Scripts::StartScene(script);
		g_pendingWatchCell = Scripts::IsWatch(script) ? CellId(RE::PlayerCharacter::GetSingleton()) : 0;
		CaptureWatchPoses();
		return run;
	}

	void ClearPendingScript(const std::string& a_run)
	{
		if (a_run.empty() || a_run != g_pendingRun) return;
		g_pendingScript.clear();
		g_pendingRun.clear();
		g_pendingQuestRun.clear();
		g_pendingRoles.clear();
		g_pendingActors.clear();
		g_pendingStart.clear();
		g_pendingWatchCell = 0;
		g_pendingWatchPoses.clear();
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
			const auto now = Lower(CurrentScene(g_threadId.load()));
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

	void BindWatch(std::uint32_t a_thread, const std::string& a_run)
	{
		if (!a_thread) return;
		SKSE::GetTaskInterface()->AddTask([a_thread, a_run]() { TryBindWatch(a_thread, a_run); });
	}

	bool Watching() { return g_watch && g_active.load(); }

	void WatchEndBeat(const std::string& a_script, std::uint64_t a_epoch, const std::string& a_beat)
	{
		if (!g_watch || !g_active.load() || g_epoch.load() != a_epoch || g_script != a_script) return;
		g_watchEndBeat = a_beat;
		if (a_beat.empty() && !g_watchReading) g_watchFinale = nullptr;
	}

	// the watcher walks away: the NPCs carry on without the story
	bool Leave(std::string& a_err)
	{
		if (!Watching()) {
			a_err = "no watch scene is running";
			return false;
		}
		TeardownWatch("the watcher left", !g_watchEndBeat.empty(), true);
		return true;
	}

	namespace
	{
		class JoinSortCallback : public RE::BSScript::IStackCallbackFunctor
		{
		public:
			explicit JoinSortCallback(std::function<void(const RE::BSScript::Variable&)> a_then) :
				_then(std::move(a_then)) {}
			void operator()(RE::BSScript::Variable a_result) override
			{
				SKSE::GetTaskInterface()->AddTask([then = _then, result = std::move(a_result)]() { then(result); });
			}
			void SetObject(const RE::BSTSmartPointer<RE::BSScript::Object>&) override {}

		private:
			std::function<void(const RE::BSScript::Variable&)> _then;
		};

		// OStim sorts the same authored arrangement again during migration.
		void MigrateWatch(const std::string& a_beat, const std::vector<RE::FormID>& a_ids, const Scripts::Pick& a_pick)
		{
			const auto thread = g_threadId.load();
			const auto run = g_watchRun;
			// the next story waits for the player's thread to start (it carries the watch's run in its metadata)
			g_pendingScript = a_pick.id;
			g_pendingRun = run;
			g_pendingQuestRun.clear();
			g_pendingRoles = FormIds(a_pick.roles);
			g_pendingActors = a_ids;
			g_pendingStart.clear();   // OStim picks the migrated thread's start node
			g_join = { true, run, g_epoch.load() };
			auto* ctx = new std::string(run);
			const auto done = [](std::int32_t a_new, void* a_ctx) {
				const std::unique_ptr<std::string> pendingRun(static_cast<std::string*>(a_ctx));
				if (a_new >= 0) return;
				SKSE::GetTaskInterface()->AddTask([run = std::move(*pendingRun)]() {
					FailJoin(run, "OStim could not migrate the watch thread");
				});
			};
			// the watch's story is over now: its camera hands over (the player's scene starts on the same camera mode)
			Camera::WatchEnd("join", Camera::WatchExit::Join);
			const auto ok = g_thread->MigrateThread(thread, a_ids.data(), static_cast<std::uint32_t>(a_ids.size()), done, ctx, 500);
			// OStim invokes the callback even on synchronous refusal. It owns ctx and handles failure on the game thread.
			if (ok < 0) return;
			logger::info("join: thread {} migrates with the player ({} actors) -> {}", thread, a_ids.size(), a_pick.id);
			// the old watch thread ends on its own: its events are ignored from here; the page shows the story that ended
			const auto closingEpoch = g_epoch.load();
			if (const auto script = g_storyLifetime.EndFromThread(closingEpoch); !script.empty()) FinishStory(script, closingEpoch, a_beat, true);
			ClearWatch();
			std::thread([run]() {
				std::this_thread::sleep_for(std::chrono::seconds(15));
				SKSE::GetTaskInterface()->AddTask([run]() {
					FailJoin(run, "no player scene started within 15 s");
				});
			}).detach();
		}

		struct JoinPreflight
		{
			std::string story;
			std::string beat;
			std::uint64_t epoch;
			RE::FormID player;
			std::chrono::steady_clock::time_point deadline;
			std::vector<RE::FormID> watchActors;
			std::map<std::string, RE::Actor*> watchRoles;
			std::set<std::string> tried;
			std::string refusal;
			std::function<void(std::string)> reply;
		};

		RE::FormID ActorId(const RE::Actor* a_actor) { return a_actor->GetFormID(); }

		bool CanCheckJoin(const JoinPreflight& a_check, const std::vector<RE::Actor*>& a_actors)
		{
			if (g_epoch.load() != a_check.epoch || !Watching() || g_join.on ||
				!g_thread->IsThreadValid(g_threadId.load()) || g_watchEndBeat != a_check.beat) return false;
			if (std::chrono::steady_clock::now() >= a_check.deadline)
				a_check.reply("You can't join. OStim took too long to check the positions.");
			else if (!std::ranges::equal(a_actors, a_check.watchActors, {}, ActorId))
				a_check.reply("You can't join. The watch cast has changed.");
			else if (g_thread->IsActorInAnyThread(a_check.player))
				a_check.reply("You can't join while you're in another scene.");
			else return true;
			return false;
		}

		void TryJoinVersion(const std::shared_ptr<JoinPreflight>& a_check)
		{
			auto cast = Actors();
			if (!CanCheckJoin(*a_check, cast)) return;
			const auto player = RE::PlayerCharacter::GetSingleton();
			if (!player) {
				a_check->reply("You can't join. The player is unavailable.");
				return;
			}
			cast.push_back(player);
			auto arrangement = Scripts::ArrangeJoin(a_check->story, cast, a_check->watchRoles, a_check->tried);
			if (!arrangement.why.empty()) {
				const auto& reason = a_check->refusal.empty() ? arrangement.why : a_check->refusal;
				a_check->reply(reason == "sexes" ? "You can't join. OStim's positions don't fit the next story." :
					"You can't join. The next story is unavailable (" + reason + ").");
				return;
			}
			a_check->tried.insert(arrangement.id);
			std::vector<RE::FormID> ids;
			std::ranges::transform(arrangement.actors, std::back_inserter(ids), ActorId);

			// OActorUtil.Sort uses the same empty dominant list and player index as MigrateThread.
			const auto onSorted = [check = a_check, id = std::move(arrangement.id), roles = std::move(arrangement.roles),
				ids = std::move(ids)](const RE::BSScript::Variable& a_result) {
				if (!CanCheckJoin(*check, Actors())) return;
				const auto sorted = a_result.IsArray() ? a_result.Unpack<std::vector<RE::Actor*>>() : std::vector<RE::Actor*>();
				if (std::ranges::any_of(sorted, [](const RE::Actor* a_actor) { return !a_actor; }) ||
					!std::ranges::is_permutation(sorted, ids, {}, ActorId)) {
					check->reply("You can't join. OStim couldn't check the positions.");
					return;
				}
				const auto pick = Scripts::CheckJoinVersion(id, sorted, &roles);
				if (!pick.why.empty()) {
					check->refusal = pick.why;
					TryJoinVersion(check);   // arrange the next version before asking OStim to sort it
					return;
				}
				MigrateWatch(check->beat, ids, pick);
				check->reply({});
			};
			const auto vm = RE::BSScript::Internal::VirtualMachine::GetSingleton();
			RE::BSTSmartPointer<RE::BSScript::IStackCallbackFunctor> cb{ new JoinSortCallback(onSorted) };
			const auto args = RE::MakeFunctionArguments(std::move(arrangement.actors), std::vector<RE::Actor*>{}, -1);
			if (!vm || !vm->DispatchStaticCall("OActorUtil", "Sort", args, cb))
				a_check->reply("You can't join. OStim couldn't check the positions.");
		}
	}

	void Join(const std::string& a_script, const std::string& a_beat, std::function<void(std::string)> a_done)
	{
		if (g_watchReading) {
			Notify("The scene has already ended.");
			a_done("The scene has already ended.");
			return;
		}
		if (!Watching() || !g_thread || g_join.on || g_script != a_script) {
			a_done("This watch scene is no longer available to join.");
			return;
		}
		const auto reply = [done = std::move(a_done)](std::string a_err) {
			if (!a_err.empty()) Notify(a_err);
			done(std::move(a_err));
		};
		const auto sc = Scripts::Get(a_script);
		const auto beats = sc.is_object() && sc.contains("beats") && sc["beats"].is_object() ? sc["beats"] : json::object();
		const auto beatId = Scripts::CanonicalBeat(a_script, a_beat);
		const auto beat = beats.contains(beatId) ? beats[beatId] : json();
		const auto then = beat.is_object() && beat.contains("then") && beat["then"].is_object() ? beat["then"] : json();
		const auto story = then.is_object() ? then.value("story", std::string()) : std::string();
		if (beatId != g_watchEndBeat || story.empty() || !then.value("join", false)) {
			reply("You can't join from this beat.");
			return;
		}
		const auto player = RE::PlayerCharacter::GetSingleton();
		if (!player || InAnyThread(player)) {
			reply("You can't join while you're in another scene.");
			return;
		}
		auto check = std::make_shared<JoinPreflight>();
		check->story = story;
		check->beat = beatId;
		check->epoch = g_epoch.load();
		check->player = player->GetFormID();
		check->deadline = std::chrono::steady_clock::now() + std::chrono::seconds(4);   // the page waits 5 s for a reply
		check->reply = reply;
		const auto cast = Actors();
		std::ranges::transform(cast, std::back_inserter(check->watchActors), ActorId);
		for (const auto& [role, id] : g_roles)
			if (const auto actor = std::ranges::find(cast, id, ActorId); actor != cast.end()) check->watchRoles.emplace(role, *actor);
		TryJoinVersion(check);
	}

	void OnPreLoad()
	{
		RevertWatchPoses();
		Camera::WatchEnd("load");
		Camera::RestoreHandedOffSettings();
		ClearWatch();
		g_join = {};
		Scripts::CaptureDroppedRun(g_storyLifetime.Playing(g_epoch.load()), g_playingRun);
		Scripts::CaptureDroppedRun(g_script, g_scriptRun);
		Scripts::CaptureDroppedRun(g_pendingScript, g_pendingRun);
		Scripts::CaptureDroppedRun(g_chain.story, g_chain.run);
		g_climaxThread = Climax::ThreadBoundary();
		g_storyLifetime = {};
		g_playingRun.clear();
		ChainClear();
		Camera::SceneEnd();
		g_test.clear();
		SelectStory({});
		ClearPendingScript(g_pendingRun);
		g_roles.clear();
		g_owned = false;
		++g_startSeq;
		g_offers = json::array();
		if (View::Shown()) View::Send(R"({"type":"reset","data":{}})");   // the page drops its story without an end event
		if (g_active.exchange(false)) ++g_epoch;
		View::Hide("load");
	}

	void SaveWatchPoses(SKSE::SerializationInterface* a_intfc, std::uint32_t a_type)
	{
		if (!Watching() || g_watchReading || g_watchPoses.empty() || !g_thread->IsThreadValid(g_threadId.load())) return;
		std::vector<WatchActorPose> poses;
		for (auto pose : g_watchPoses) {
			const auto actor = RE::TESForm::LookupByID<RE::Actor>(pose.actor);
			if (!actor || CellId(actor) != pose.cell) continue;
			pose.inScene = actor->GetPosition();
			poses.push_back(pose);
		}
		if (!poses.empty() && a_intfc->OpenRecord(a_type, 1)) {
			for (const auto& pose : poses) a_intfc->WriteRecordData(&pose, sizeof(pose));
		}
	}

	void LoadWatchPoses(SKSE::SerializationInterface* a_intfc, std::uint32_t a_version, std::uint32_t a_length)
	{
		if (a_version != 1 || a_length % sizeof(WatchActorPose) || a_length > 8 * sizeof(WatchActorPose)) return;
		for (std::size_t i = 0; i < a_length / sizeof(WatchActorPose); ++i) {
			WatchActorPose pose{};
			if (a_intfc->ReadRecordData(&pose, sizeof(pose)) != sizeof(pose)) return;
			if (a_intfc->ResolveFormID(pose.actor, pose.actor) && a_intfc->ResolveFormID(pose.cell, pose.cell))
				g_loadedWatchPoses.push_back(pose);
		}
	}

	void RevertWatchPoses() { g_loadedWatchPoses.clear(); }

	void RestoreWatchPoses()
	{
		const auto poses = std::exchange(g_loadedWatchPoses, {});
		if (poses.empty()) return;
		const auto seq = g_startSeq;
		SKSE::GetTaskInterface()->AddTask([poses, seq]() {
			// By the next game task, OStim has processed PostLoadGame and released the serialized actors.
			if (g_startSeq != seq) return;
			for (const auto& pose : poses) {
				const auto actor = RE::TESForm::LookupByID<RE::Actor>(pose.actor);
				if (!actor || actor->IsPlayerRef() || actor->IsDead() || CellId(actor) != pose.cell || InAnyThread(actor) ||
					actor->GetPosition().GetDistance(pose.inScene) > 32.0f) continue;
				actor->SetPosition(pose.before, true);
				actor->SetAngle(pose.angle);
				logger::info("watch load: restored actor {:08X} to their pre-watch position", pose.actor);
			}
		});
	}
}
