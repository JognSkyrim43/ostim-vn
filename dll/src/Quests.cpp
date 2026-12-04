// Quests made without code (docs/quests.md): a pack's quests.json and the light plugin the Studio exports from it.
// The plugin holds the quest, its journal and objectives, and per start either a player dialogue line (Talk to) or
// an Activate entry in the quest's perk (Interact: a prompt such as "Pet" on the actor, which casts the start's spell
// on it), with its conditions; it has no scripts. This file is what the scripts would have done:
//   - the player picks a start's line (TESTopicInfoEvent, topic end, for an INFO quests.json names), or presses its
//     prompt (TESMagicEffectApplyEvent: the start's effect lands on the actor, cast by the player): the start's story
//     plays with that actor (OStimVN.CheckScript, then OStimVN.StartScriptWith, the same Papyrus a dialogue fragment
//     or an effect script calls); a start without a story applies its end effects at once;
//   - a game loads (or the quests reload): the player gets each quest's perk, so its prompts can show;
//   - the story reaches its end (OSV_ScriptEnd with 1, Scripts::SendEvent): the start's onEnd (quest stages through
//     Papyrus Quest.SetStage / CompleteQuest on the quest, flags through Scripts::ApplySets);
//   - a quest's stage changes, it starts, or a game loads: its objectives follow the stage (shown from their stage on,
//     completed once a later stage is reached), and a quest that started without its start-up stage gets it;
//   - flags change: each start with flag conditions has a global in the plugin (its INFO checks GetGlobalValue == 1),
//     set to 1 while the flags pass.
// Game thread, except FlagsChanged (any thread: it queues a task).
#include "OSV.h"

namespace OSV::Quests
{
	namespace
	{
		using Var = RE::BSScript::Variable;
		using Then = std::function<void(const Var&)>;

		struct Objective
		{
			std::uint16_t index = 0;
			std::uint16_t stage = 0;
		};
		struct QuestDef
		{
			std::string                pack, key, title;
			RE::FormID                 form = 0;
			RE::FormID                 perk = 0;   // the prompts of its Interact starts; 0 without any
			bool                       startsWithGame = true;
			std::vector<std::uint16_t> stages;   // ascending
			std::vector<Objective>     objectives;
		};
		struct StartDef
		{
			std::string pack, quest, id, story, refuse, npc;
			bool        interact = false;   // a prompt on the actor (its effect), not a dialogue line (its INFO)
			RE::FormID  info = 0, gate = 0;   // info: the INFO of a Talk to start, the MGEF of an Interact start
			json        flags = json::object();   // when.flags: { key: comparison }
			json        onEnd = json::object();
		};
		struct Data
		{
			std::map<RE::FormID, StartDef>  starts;   // by the runtime form id of the INFO (Talk to) or the MGEF (Interact)
			std::map<RE::FormID, QuestDef>  quests;   // by the quest's runtime form id
			std::map<std::string, RE::FormID> keys;   // "<pack>|<quest key>" -> quest form id
		};

		std::mutex                  g_lock;
		std::shared_ptr<const Data> g_data = std::make_shared<Data>();
		std::atomic<bool>           g_gatesQueued{ false };
		// the start whose story plays now (one player scene at a time); its onEnd waits for OSV_ScriptEnd
		struct Pending
		{
			std::string story;
			RE::FormID  info = 0;
		};
		std::optional<Pending> g_pending;

		std::shared_ptr<const Data> Snapshot()
		{
			std::scoped_lock l(g_lock);
			return g_data;
		}

		std::string StrOf(const json& a_j, const char* a_k)
		{
			return a_j.is_object() && a_j.contains(a_k) && a_j[a_k].is_string() ? a_j[a_k].get<std::string>() : std::string();
		}

		// "000800" -> the runtime form id in that plugin, or 0
		RE::FormID Resolve(const std::string& a_hex, const std::string& a_plugin)
		{
			if (a_hex.empty()) return 0;
			try {
				const auto local = static_cast<RE::FormID>(std::stoul(a_hex, nullptr, 16));
				const auto dh = RE::TESDataHandler::GetSingleton();
				const auto f = dh ? dh->LookupForm(local, a_plugin) : nullptr;
				return f ? f->GetFormID() : 0;
			} catch (...) {
				return 0;
			}
		}

		// a comparison as the checker writes it: ">=20", "<3", "==1", "!=0", or a bare number (==)
		bool Compare(std::int32_t a_v, const json& a_cond)
		{
			std::string s = a_cond.is_string() ? a_cond.get<std::string>() : a_cond.is_number() ? std::to_string(a_cond.get<std::int64_t>()) : std::string();
			std::erase_if(s, [](unsigned char c) { return std::isspace(c); });
			std::string op = "==";
			for (const char* o : { ">=", "<=", "==", "!=", ">", "<" })
				if (s.rfind(o, 0) == 0) {
					op = o;
					s = s.substr(std::string_view(o).size());
					break;
				}
			std::int32_t n = 0;
			try {
				n = std::stoi(s);
			} catch (...) {
				return false;
			}
			if (op == ">=") return a_v >= n;
			if (op == "<=") return a_v <= n;
			if (op == ">") return a_v > n;
			if (op == "<") return a_v < n;
			if (op == "!=") return a_v != n;
			return a_v == n;
		}

		class Callback : public RE::BSScript::IStackCallbackFunctor
		{
		public:
			explicit Callback(Then a_then) :
				_then(std::move(a_then)) {}
			void operator()(Var a_result) override
			{
				if (!_then) return;
				// the VM calls back from its own update; continue on the game thread
				SKSE::GetTaskInterface()->AddTask([then = _then, r = a_result]() { then(r); });
			}
			void SetObject(const RE::BSTSmartPointer<RE::BSScript::Object>&) override {}

		private:
			Then _then;
		};

		template <class... Args>
		bool CallStatic(const char* a_class, const char* a_fn, Then a_then, Args&&... a_args)
		{
			const auto vm = RE::BSScript::Internal::VirtualMachine::GetSingleton();
			if (!vm) return false;
			RE::BSTSmartPointer<RE::BSScript::IStackCallbackFunctor> cb{ new Callback(std::move(a_then)) };
			const auto args = RE::MakeFunctionArguments(std::forward<Args>(a_args)...);
			return vm->DispatchStaticCall(a_class, a_fn, args, cb);
		}

		// Papyrus Quest.<fn>(args) on a quest of the plugin. A quest without scripts has no bound object yet: packing the
		// form into a Variable binds the game's own "Quest" object to it, as for any form a native hands to Papyrus.
		template <class... Args>
		bool CallQuest(RE::TESQuest* a_quest, const char* a_fn, Args&&... a_args)
		{
			const auto vm = RE::BSScript::Internal::VirtualMachine::GetSingleton();
			if (!vm || !a_quest) return false;
			Var v;
			v.Pack(a_quest);
			auto obj = v.GetObject();
			if (!obj) return false;
			RE::BSTSmartPointer<RE::BSScript::IStackCallbackFunctor> cb{ new Callback(nullptr) };
			const auto args = RE::MakeFunctionArguments(std::forward<Args>(a_args)...);
			return vm->DispatchMethodCall(obj, a_fn, args, cb);
		}

		// Papyrus Debug.Notification (the corner message)
		void Notify(const std::string& a_msg)
		{
			if (!CallStatic("Debug", "Notification", nullptr, RE::BSFixedString(a_msg))) logger::warn("quests: Debug.Notification could not be called");
		}

		void SetStage(RE::TESQuest* a_quest, std::uint16_t a_stage, const std::string& a_why)
		{
			if (!a_quest) return;
			logger::info("quests: {} stage {} ({})", a_quest->GetFormEditorID(), a_stage, a_why);
			if (!CallQuest(a_quest, "SetStage", static_cast<std::int32_t>(a_stage))) {
				logger::warn("quests: Quest.SetStage could not be called on {}; setting the stage directly", a_quest->GetFormEditorID());
				a_quest->SetStage(a_stage);
			}
		}

		// the rule QuestCore.objectiveState mirrors (view/dev/studio/js/quest-core.js): shown from its stage on, done once
		// the quest reaches a later stage of its own or completes
		enum class Want { kHidden, kShown, kDone };
		Want WantOf(const QuestDef& a_q, std::uint16_t a_stage, std::uint16_t a_objStage, bool a_completed)
		{
			if (a_stage < a_objStage) return Want::kHidden;
			const auto later = std::ranges::find_if(a_q.stages, [&](std::uint16_t s) { return s > a_objStage; });
			if (a_completed || (later != a_q.stages.end() && a_stage >= *later)) return Want::kDone;
			return Want::kShown;
		}

		void Sync(const QuestDef& a_def)
		{
			const auto q = RE::TESForm::LookupByID<RE::TESQuest>(a_def.form);
			if (!q || !q->IsRunning()) return;
			auto stage = q->GetCurrentStageID();
			// a quest that runs without its start-up stage (the plugin added to a save, or the stage did not run)
			if (stage == 0 && a_def.startsWithGame && !a_def.stages.empty() && !q->IsCompleted()) {
				SetStage(q, a_def.stages.front(), "start-up stage");
				return;   // the stage event syncs the objectives
			}
			const bool done = q->IsCompleted();
			for (const auto& o : a_def.objectives) {
				RE::BGSQuestObjective* obj = nullptr;
				for (const auto x : q->objectives)
					if (x && x->index == o.index) obj = x;
				if (!obj) continue;
				const auto state = obj->state.get();
				const auto want = WantOf(a_def, stage, o.stage, done);
				if (want == Want::kShown && state == RE::QUEST_OBJECTIVE_STATE::kDormant)
					CallQuest(q, "SetObjectiveDisplayed", static_cast<std::int32_t>(o.index), true, false);
				else if (want == Want::kDone && state == RE::QUEST_OBJECTIVE_STATE::kDisplayed)
					CallQuest(q, "SetObjectiveCompleted", static_cast<std::int32_t>(o.index), true);
			}
		}

		void RefreshGates()
		{
			g_gatesQueued = false;
			const auto d = Snapshot();
			for (const auto& [_, s] : d->starts) {
				if (!s.gate) continue;
				const auto g = RE::TESForm::LookupByID<RE::TESGlobal>(s.gate);
				if (!g) continue;
				bool pass = true;
				for (const auto& [k, c] : s.flags.items())
					if (!Compare(Scripts::GetFlag(k), c)) pass = false;
				const float v = pass ? 1.0f : 0.0f;
				if (g->value != v) {
					g->value = v;
					logger::info("quests: start '{}' ({} / {}): its flag conditions {}", s.id, s.pack, s.quest, pass ? "pass: the line shows" : "fail: the line is hidden");
				}
			}
		}

		void ApplyEnd(const StartDef& a_s)
		{
			const auto d = Snapshot();
			const auto& e = a_s.onEnd;
			logger::info("quests: start '{}' ({} / {}): applying its end {}", a_s.id, a_s.pack, a_s.quest, e.dump());
			if (e.contains("flags") && e["flags"].is_object()) Scripts::ApplySets(e["flags"]);
			const auto quest = [&](const std::string& a_key) -> RE::TESQuest* {
				const auto it = d->keys.find(a_s.pack + "|" + a_key);
				return it == d->keys.end() ? nullptr : RE::TESForm::LookupByID<RE::TESQuest>(it->second);
			};
			if (e.contains("stage") && e["stage"].is_number_integer()) SetStage(quest(a_s.quest), static_cast<std::uint16_t>(e["stage"].get<int>()), "after start '" + a_s.id + "'");
			if (e.contains("quests") && e["quests"].is_object())
				for (const auto& [k, v] : e["quests"].items())
					if (v.is_number_integer()) SetStage(quest(k), static_cast<std::uint16_t>(v.get<int>()), "after start '" + a_s.id + "'");
			if (e.value("complete", false))
				if (const auto q = quest(a_s.quest); q && !CallQuest(q, "CompleteQuest")) logger::warn("quests: Quest.CompleteQuest could not be called");
		}

		// the player picked a start's line (the speaker) or pressed its prompt (the actor it was on): play its story with
		// them, or apply its end
		void OnStart(const StartDef& a_s, RE::Actor* a_speaker)
		{
			if (a_s.story.empty()) {
				ApplyEnd(a_s);
				return;
			}
			if (!a_speaker) return;
			const auto handle = a_speaker->GetHandle();
			const auto who = std::string(a_speaker->GetDisplayFullName());
			logger::info("quests: '{}' ({} / {}): starting story {} with {}", a_s.id, a_s.pack, a_s.quest, a_s.story, who);
			const bool ok = CallStatic("OStimVN", "CheckScript", [a_s, handle, who](const Var& r) {
				const std::string why = r.IsString() ? std::string(r.GetString()) : std::string("?");
				const auto speaker = handle.get();
				if (!why.empty() || !speaker) {
					logger::info("quests: story {} can't play now: {}", a_s.story, why.empty() ? "the speaker is gone" : why);
					Notify(!a_s.refuse.empty() ? who + ": " + a_s.refuse : who + ": Not now." + (why == "busy" ? "" : " (" + why + ")"));
					return;
				}
				const bool ok2 = CallStatic("OStimVN", "StartScriptWith", [a_s](const Var& t) {
					const auto thread = t.IsInt() ? t.GetSInt() : -1;
					if (thread < 0) {
						logger::warn("quests: story {} did not start (OStimVN.log above says why)", a_s.story);
						return;
					}
					g_pending = Pending{ a_s.story, a_s.info };
				},
					RE::BSFixedString(a_s.story), speaker.get(), static_cast<RE::Actor*>(nullptr), static_cast<RE::Actor*>(nullptr), static_cast<RE::Actor*>(nullptr));
				if (!ok2) logger::error("quests: OStimVN.StartScriptWith could not be called (is Scripts/OStimVN.pex installed?)");
			},
				RE::BSFixedString(a_s.story), std::vector<RE::Actor*>{ a_speaker });
			if (!ok) logger::error("quests: OStimVN.CheckScript could not be called (is Scripts/OStimVN.pex installed?)");
		}

		// each quest with Interact starts has a perk; the player needs it for the prompts to show. AddPerk keeps it in
		// the save; a quest's perk is given again on every load, so a new game and an old save both get it.
		void GrantPerks()
		{
			const auto pc = RE::PlayerCharacter::GetSingleton();
			if (!pc) return;
			const auto d = Snapshot();
			for (const auto& [_, q] : d->quests) {
				if (!q.perk) continue;
				const auto perk = RE::TESForm::LookupByID<RE::BGSPerk>(q.perk);
				if (!perk) continue;
				if (pc->HasPerk(perk)) continue;
				pc->AddPerk(perk);
				logger::info("quests: pack {}: the player gets the perk of quest '{}' (its prompts)", q.pack, q.key);
			}
		}

		class Sink :
			public RE::BSTEventSink<RE::TESTopicInfoEvent>,
			public RE::BSTEventSink<RE::TESMagicEffectApplyEvent>,
			public RE::BSTEventSink<RE::TESQuestStageEvent>,
			public RE::BSTEventSink<RE::TESQuestStartStopEvent>
		{
		public:
			static Sink* Get()
			{
				static Sink s;
				return &s;
			}
			RE::BSEventNotifyControl ProcessEvent(const RE::TESTopicInfoEvent* a_e, RE::BSTEventSource<RE::TESTopicInfoEvent>*) override
			{
				if (!a_e || a_e->type.get() != RE::TESTopicInfoEvent::TopicInfoEventType::kTopicEnd) return RE::BSEventNotifyControl::kContinue;
				const auto d = Snapshot();
				const auto it = d->starts.find(a_e->topicInfoFormID);
				if (it == d->starts.end() || it->second.interact) return RE::BSEventNotifyControl::kContinue;
				const auto ref = a_e->speakerRef.get();
				const auto actor = ref ? ref->As<RE::Actor>() : nullptr;
				const RE::ActorHandle h = actor ? actor->GetHandle() : RE::ActorHandle();
				const auto start = it->second;
				SKSE::GetTaskInterface()->AddTask([start, h]() { OnStart(start, h.get().get()); });
				return RE::BSEventNotifyControl::kContinue;
			}
			// an Interact start's prompt: its perk entry casts the start's spell from the player on the actor, and the
			// spell's one effect lands on them
			RE::BSEventNotifyControl ProcessEvent(const RE::TESMagicEffectApplyEvent* a_e, RE::BSTEventSource<RE::TESMagicEffectApplyEvent>*) override
			{
				if (!a_e || !a_e->magicEffect) return RE::BSEventNotifyControl::kContinue;
				const auto d = Snapshot();
				const auto it = d->starts.find(a_e->magicEffect);
				if (it == d->starts.end() || !it->second.interact) return RE::BSEventNotifyControl::kContinue;
				const auto caster = a_e->caster.get();
				if (!caster || !caster->IsPlayerRef()) return RE::BSEventNotifyControl::kContinue;
				const auto target = a_e->target.get();
				const auto actor = target ? target->As<RE::Actor>() : nullptr;
				if (!actor || actor->IsPlayerRef()) return RE::BSEventNotifyControl::kContinue;
				const RE::ActorHandle h = actor->GetHandle();
				const auto start = it->second;
				SKSE::GetTaskInterface()->AddTask([start, h]() { OnStart(start, h.get().get()); });
				return RE::BSEventNotifyControl::kContinue;
			}
			RE::BSEventNotifyControl ProcessEvent(const RE::TESQuestStageEvent* a_e, RE::BSTEventSource<RE::TESQuestStageEvent>*) override
			{
				if (a_e) Queue(a_e->formID);
				return RE::BSEventNotifyControl::kContinue;
			}
			RE::BSEventNotifyControl ProcessEvent(const RE::TESQuestStartStopEvent* a_e, RE::BSTEventSource<RE::TESQuestStartStopEvent>*) override
			{
				if (a_e && a_e->started) Queue(a_e->formID);
				return RE::BSEventNotifyControl::kContinue;
			}

		private:
			static void Queue(RE::FormID a_quest)
			{
				const auto d = Snapshot();
				if (!d->quests.contains(a_quest)) return;
				SKSE::GetTaskInterface()->AddTask([a_quest]() {
					const auto d2 = Snapshot();
					if (const auto it = d2->quests.find(a_quest); it != d2->quests.end()) Sync(it->second);
				});
			}
		};
	}

	void Load()
	{
		auto d = std::make_shared<Data>();
		const auto root = std::filesystem::path(GameRelative("Data/OStimVN/scripts"));
		const auto newer = Scripts::NewerApiPacks();
		const auto dh = RE::TESDataHandler::GetSingleton();
		std::error_code ec;
		std::vector<std::filesystem::path> files;
		if (std::filesystem::is_directory(root, ec))
			for (const auto& p : std::filesystem::directory_iterator(root, ec))
				if (p.is_directory(ec) && std::filesystem::exists(p.path() / "pack.json", ec) && std::filesystem::exists(p.path() / "quests.json", ec) &&
					std::ranges::find(newer, p.path().filename().string()) == newer.end())
					files.push_back(p.path() / "quests.json");
		std::ranges::sort(files);
		for (const auto& f : files) {
			const auto pack = f.parent_path().filename().string();
			json m;
			try {
				std::ifstream in(f, std::ios::binary);
				m = json::parse(in);
			} catch (const std::exception& e) {
				logger::error("quests: {} does not load: {}", f.string(), e.what());
				continue;
			}
			const auto plugin = StrOf(m, "plugin");
			if (plugin.empty() || !dh || (!dh->LookupLoadedModByName(plugin) && !dh->LookupLoadedLightModByName(plugin))) {
				logger::warn("quests: pack {}: the plugin '{}' is not enabled: its quests are off (enable it in the load order)", pack, plugin);
				continue;
			}
			if (!m.contains("quests") || !m["quests"].is_object()) continue;
			std::size_t nq = 0, ns = 0;
			for (const auto& [qk, q] : m["quests"].items()) {
				if (!q.is_object()) continue;
				QuestDef qd;
				qd.pack = pack;
				qd.key = qk;
				qd.title = StrOf(q, "title");
				qd.startsWithGame = q.value("startsWithGame", true);
				qd.form = Resolve(q.contains("fids") ? StrOf(q["fids"], "quest") : std::string(), plugin);
				if (!qd.form) {
					logger::warn("quests: pack {}: quest '{}' is not in {} (export the plugin again from the Studio)", pack, qk, plugin);
					continue;
				}
				for (const auto& s : q.value("stages", json::array())) {
					if (!s.is_object() || !s.contains("stage") || !s["stage"].is_number_integer()) continue;
					const auto n = static_cast<std::uint16_t>(s["stage"].get<int>());
					qd.stages.push_back(n);
					for (const auto& o : s.value("objectives", json::array()))
						if (o.is_object() && o.contains("index") && o["index"].is_number_integer()) qd.objectives.push_back({ static_cast<std::uint16_t>(o["index"].get<int>()), n });
				}
				std::ranges::sort(qd.stages);
				bool prompts = false;
				for (const auto& st : q.value("starts", json::array())) {
					if (!st.is_object() || !st.contains("fids")) continue;
					StartDef sd;
					sd.pack = pack;
					sd.quest = qk;
					sd.id = StrOf(st, "id");
					sd.story = StrOf(st, "story");
					sd.refuse = StrOf(st, "refuse");
					sd.npc = StrOf(st, "npc");
					// an Interact start has "interact" (the prompt's word); its trigger is its effect, not a dialogue INFO
					sd.interact = st.contains("interact");
					sd.info = Resolve(StrOf(st["fids"], sd.interact ? "effect" : "info"), plugin);
					if (!sd.info) {
						logger::warn("quests: pack {}: start '{}' of quest '{}' is not in {} (export the plugin again)", pack, sd.id, qk, plugin);
						continue;
					}
					const auto when = st.value("when", json::object());
					if (when.is_object() && when.contains("flags") && when["flags"].is_object() && !when["flags"].empty()) {
						sd.flags = when["flags"];
						sd.gate = Resolve(StrOf(st["fids"], "gate"), plugin);
					}
					sd.onEnd = st.value("onEnd", json::object());
					if (!sd.story.empty() && !Scripts::Get(sd.story).is_object())
						logger::warn("quests: pack {}: start '{}' plays story '{}', which no pack has", pack, sd.id, sd.story);
					prompts = prompts || sd.interact;
					d->starts[sd.info] = std::move(sd);
					++ns;
				}
				if (prompts) {
					qd.perk = Resolve(q.contains("fids") ? StrOf(q["fids"], "perk") : std::string(), plugin);
					if (!qd.perk) logger::warn("quests: pack {}: quest '{}' has prompts but its perk is not in {} (export the plugin again)", pack, qk, plugin);
				}
				d->keys[pack + "|" + qk] = qd.form;
				d->quests[qd.form] = std::move(qd);
				++nq;
			}
			logger::info("quests: pack {}: {} quests, {} starts (plugin {})", pack, nq, ns, plugin);
		}
		{
			std::scoped_lock l(g_lock);
			g_data = std::move(d);
		}
		// a reload while a game runs (the MCM's Reload stories) may bring a new quest's perk
		if (const auto t = SKSE::GetTaskInterface()) t->AddTask([]() { GrantPerks(); });
	}

	void Register()
	{
		const auto src = RE::ScriptEventSourceHolder::GetSingleton();
		if (!src) {
			logger::error("quests: no script event source: quest dialogue won't start stories");
			return;
		}
		src->AddEventSink<RE::TESTopicInfoEvent>(Sink::Get());
		src->AddEventSink<RE::TESMagicEffectApplyEvent>(Sink::Get());
		src->AddEventSink<RE::TESQuestStageEvent>(Sink::Get());
		src->AddEventSink<RE::TESQuestStartStopEvent>(Sink::Get());
	}

	void OnGameLoaded()
	{
		g_pending.reset();
		GrantPerks();
		RefreshGates();

		const auto d = Snapshot();
		for (const auto& [_, q] : d->quests) Sync(q);
	}

	void FlagsChanged()
	{
		if (g_gatesQueued.exchange(true)) return;
		if (const auto t = SKSE::GetTaskInterface()) t->AddTask([]() { RefreshGates(); });
		else g_gatesQueued = false;
	}

	void OnScriptEnd(const std::string& a_script, float a_finished)
	{
		if (!g_pending || Scripts::Story(a_script) != Scripts::Story(g_pending->story)) return;
		const auto p = *g_pending;
		g_pending.reset();
		if (a_finished < 1.0f) {
			logger::info("quests: story {} ended before its end ({}): its start's end effects wait for another try", a_script, a_finished);
			return;
		}
		const auto d = Snapshot();
		if (const auto it = d->starts.find(p.info); it != d->starts.end()) ApplyEnd(it->second);
	}
}
