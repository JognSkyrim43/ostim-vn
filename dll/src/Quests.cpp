// Quests made without code (docs/quests.md): a pack's quests.json and the light plugin the Studio exports from it.
// The plugin holds the quest, its journal and objectives, and per start either a player dialogue line (Talk to) or
// an Activate entry in the quest's perk (Interact: a prompt such as "Pet" on the actor, which casts the start's spell
// on it) or a lesser power the player casts at the actor (Cast a spell), with its conditions; it has no scripts. This
// file is what the scripts would have done:
//   - the player picks a start's line (TESTopicInfoEvent, topic end, for an INFO quests.json names), or presses its
//     prompt (TESMagicEffectApplyEvent: the start's effect lands on the actor, cast by the player): the start's story
//     plays with that actor (OStimVNQuestPreflight.CheckStart, then OStimVN.StartQuestScript); a start without a
//     story applies its end effects at once, with dialogue flags
//     applied at topic begin so Skyrim can evaluate follow-up choices against the updated gates;
//   - a start has several stories: the first that can play (checked in order), or a menu of those that can play
//     (the overlay's story menu: osv_event "menu", op "menu"), the player's pick plays;
//   - a game loads (or the quests reload): the player gets each quest's perk, so its prompts can show; while a quest
//     runs the player has the powers of its spell starts (taken away once it completes or stops);
//   - the end effects can turn an actor into another form or back (Transform.cpp);
//   - the story reaches its end (OSV_ScriptEnd with 1, Scripts::SendEvent): the start's onEnd (quest stages through
//     Papyrus Quest.SetStage / CompleteQuest on the quest, flags through Scripts::ApplySets);
//   - a quest's stage changes, it starts, or a game loads: its objectives follow the stage (shown from their stage on,
//     completed once a later stage is reached), and a quest that started without its start-up stage gets it;
//   - flags change: each start with flag conditions has a global in the plugin (its INFO checks GetGlobalValue == 1),
//     set to 1 while the flags pass;
//   - a start with a cooldown has a float global (the day it is ready again; its conditions compare it with
//     GameDaysPassed): its end sets it to now + the hours, or to never for "once";
//   - affection: an actor's value is its rank in a hidden faction of the plugin (conditions read GetFactionRank);
//     the end effects raise or lower it, the player gets a notice, and a vanilla relationship rank follows
//     (Actor.SetRelationshipRank: only raised unless the author allows lowering).
//   - another mod's quest changes stage, starts, or a game loads: a quest with startsAfter (docs/extend-a-mod.md)
//     starts at its first stage once each quest it names is at its stage;
//   - the end effects can set another mod's globals (onEnd.globals: a number, "+N", or "days+N" for a cooldown) and
//     another mod's quest stages (onEnd.quests with a form id: set once the player and the actor are out of OStim,
//     because that stage often starts the other mod's own scene);
//   - a start's endings: more end effects for the end beat the story reached (the Director's "end" event names it),
//     e.g. "original": hand over to the other mod's own scene (docs/extend-a-mod.md, "Their scene or yours").
//   - event starts (no player action): the player arrives somewhere (TESActorLocationChangeEvent), wakes up
//     (TESSleepStopEvent) or the clock reaches an hour (a timer): a few seconds later the first event start of that
//     kind whose conditions pass (a hidden magic effect in the plugin holds them; TESCondition::IsTrue on the start's
//     actor near the player, or on the player) plays its story or applies its end.
// Game thread, except FlagsChanged (any thread: it queues a task).
#include "OSV.h"
#include "IdIndex.h"
#include "OverlayLanguage.h"
#include "QuestActors.h"
#include "QuestCast.h"
#include "QuestEventQueue.h"
#include "QuestEvents.h"
#include "QuestFollow.h"
#include "RunResult.h"
#include "StoryLifetime.h"

#include <deque>

// windows.h macros that clash with names below (GetObject -> GetObjectW)
#ifdef GetObject
#	undef GetObject
#endif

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
			std::vector<RE::FormID>    powers;     // the spells of its Cast a spell starts
			bool                       startsWithGame = true;
			std::vector<std::pair<RE::FormID, json>> after;   // startsAfter: another mod's quest and its comparisons
			std::vector<std::uint16_t> stages;   // ascending
			std::vector<Objective>     objectives;
		};
		struct StartDef
		{
			std::string pack, quest, id, refuse, npc;
			std::string deferredReply;     // authored reply omitted by the exporter from a story's INFO
			std::vector<std::string> stories;   // story, or stories in order
			bool        follow = true;
			bool        menu = false;       // pick "menu": the player picks one of those that can play
			bool        dialogueRefusals = false;
			bool        interact = false;   // a prompt or a spell on the actor (its effect), not a dialogue line (its INFO)
			std::string on, event;          // kind and (for "script") name; info is the MGEF with its conditions
			int         at = -1;            // the hour of an "hour" event
			bool        parallelStages = false;
			RE::FormID  info = 0, gate = 0;   // info: the INFO of a Talk to start, the MGEF of an Interact or spell start
			RE::FormID  spell = 0;            // the SPEL whose effect it is (its conditions are checked when it lands)
			json        flags = json::object();   // when.flags: { key: comparison }
			json        onEnd = json::object();
			json        endings = json::object();   // { "<end beat>": onEnd fields }: added when the story ends there
			IdIndex     endingIds;
			RE::FormID  cooldown = 0;           // the cooldown's global (the day the start is ready again)
			float       cooldownHours = 0.0f;   // game hours; < 0: only once
		};
		// an actor with an affection value: the faction whose rank it is, and the vanilla relationship ranks it gives
		struct AffectionDef
		{
			RE::FormID                                   faction = 0;
			std::string                                  name;
			std::vector<std::pair<std::int32_t, std::int32_t>> ranks;   // (affection needed, relationship rank), ascending
			bool                                         lower = false;   // may lower the relationship rank
			bool                                         quiet = false;   // no notices
		};
		struct Data
		{
			std::map<RE::FormID, StartDef>  starts;   // by the runtime form id of the INFO (Talk to) or the MGEF (Interact)
			std::map<RE::FormID, QuestDef>  quests;   // by the quest's runtime form id
			std::map<std::string, RE::FormID> keys;   // "<pack>|<quest key>" -> quest form id
			QuestActors npcs;                       // "<pack>:<actor key>" -> its base and placed reference
			QuestEventNames eventNames;
			std::map<std::string, AffectionDef> affection;   // "<pack>|<actor key>" -> its affection faction
			std::map<RE::FormID, std::vector<RE::FormID>> watch;   // another mod's quest -> our quests that start after it
		};

		std::mutex                  g_lock;
		std::shared_ptr<const Data> g_data = std::make_shared<Data>();
		std::atomic<bool>           g_gatesQueued{ false };
		QuestEventQueue            g_events;
		// the start whose story plays now (one player scene at a time); its onEnd waits for OSV_ScriptEnd
		struct Pending
		{
			QuestLaunch     launch;
			RE::FormID      info = 0;
			RE::ActorHandle actor;   // the start's actor (a turn back after the story)
			std::string     playing;
			std::uint64_t   generation;
			std::string     refusal;  // Talk to failures after allocating the run
		};
		std::optional<Pending> g_pending;
		struct EventLaunch {};
		std::weak_ptr<EventLaunch> g_eventLaunch;   // held through the asynchronous story checks and StartScript
		// the story menu on screen: its token and what it offers
		struct Menu
		{
			std::uint64_t            token = 0;
			std::string              start;   // "<pack>|<quest>|<id>"
			RE::FormID               info = 0;
			RE::ActorHandle          actor;
			std::vector<std::string> stories;
			std::vector<bool>        solo;
			std::uint64_t            generation = 0;
			bool                     talk = false;
		};
		std::optional<Menu> g_menu;
		std::uint64_t       g_menuToken = 0;
		std::deque<std::function<void()>> g_startMessages;
		bool g_startMessagePollQueued = false;

		// Matches the records in mcm/OStimVN.esp (tools/build-follow-plugin.js).
		constexpr RE::FormID kFollowQuest = 0x801, kFollowMessage = 0x80B;
		constexpr std::array<RE::FormID, 3> kFollowInfos{ 0x803, 0x806, 0x809 };
		struct Meeting
		{
			std::uint64_t token, generation;
			RE::FormID info;
			std::string story;
			RE::ActorHandle speaker;
			std::vector<RE::ActorHandle> actors;   // exact non-player cast, empty for solo
		};
		struct Escort
		{
			Meeting meeting;
			Follow::Progress progress;
			std::optional<float> restStarted;
			bool placeRequested = false;
			bool checking = false;
		};
		std::optional<Meeting> g_where;
		bool g_whereShowing = false;
		std::optional<Escort> g_escort;
		std::uint64_t g_meetingToken = 0;

		// The native NPC activation can only be resumed after the message box closes.
		struct FollowReply
		{
			std::uint64_t token, generation;
			RE::ActorHandle speaker;
			RE::FormID npc, object;
			std::uint8_t activation;
			std::int32_t count;
			Follow::Action action = Follow::Action::further;
		};
		std::optional<FollowReply> g_followReply;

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

		// "000803" -> the runtime form id that local id has in that plugin, whether the form is loaded now or not: the game
		// loads a quest's INFOs only while the quest runs, so the line of a quest that starts later (startsAfter) is not
		// there at kDataLoaded; its id is fixed all the same (the plugin's load index and the local id). 0: no such plugin
		RE::FormID RuntimeId(const std::string& a_hex, const std::string& a_plugin)
		{
			if (a_hex.empty()) return 0;
			try {
				const auto local = static_cast<RE::FormID>(std::stoul(a_hex, nullptr, 16));
				const auto dh = RE::TESDataHandler::GetSingleton();
				const auto file = dh ? dh->LookupModByName(a_plugin) : nullptr;
				if (!file || file->compileIndex == 0xFF) return 0;
				if (file->IsLight()) return 0xFE000000u | (static_cast<RE::FormID>(file->smallFileCompileIndex) << 12) | (local & 0xFFFu);
				return (static_cast<RE::FormID>(file->compileIndex) << 24) | (local & 0xFFFFFFu);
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
		bool CallStatic(const char* a_class, const char* a_fn, Then a_then, Args... a_args)
		{
			const auto vm = RE::BSScript::Internal::VirtualMachine::GetSingleton();
			if (!vm) return false;
			RE::BSTSmartPointer<RE::BSScript::IStackCallbackFunctor> cb{ new Callback(std::move(a_then)) };
			const auto args = RE::MakeFunctionArguments(std::move(a_args)...);   // by value: FunctionArguments needs plain types, not references
			return vm->DispatchStaticCall(a_class, a_fn, args, cb);
		}

		// Papyrus Quest.<fn>(args) on a quest of the plugin. A quest without scripts has no bound object yet: packing the
		// form into a Variable binds the game's own "Quest" object to it, as for any form a native hands to Papyrus.
		template <class... Args>
		bool CallQuest(RE::TESQuest* a_quest, const char* a_fn, Args... a_args)
		{
			const auto vm = RE::BSScript::Internal::VirtualMachine::GetSingleton();
			if (!vm || !a_quest) return false;
			Var v;
			v.Pack(a_quest);
			auto obj = v.GetObject();
			if (!obj) return false;
			RE::BSTSmartPointer<RE::BSScript::IStackCallbackFunctor> cb{ new Callback(nullptr) };
			const auto args = RE::MakeFunctionArguments(std::move(a_args)...);   // by value: FunctionArguments needs plain types, not references
			return vm->DispatchMethodCall(obj, a_fn, args, cb);
		}

		// Papyrus Debug.Notification (the corner message)
		void Notify(const std::string& a_msg)
		{
			if (!CallStatic("Debug", "Notification", nullptr, RE::BSFixedString(a_msg))) logger::warn("quests: Debug.Notification could not be called");
		}

		bool CanOpenGameplayMessage()
		{
			const auto pc = RE::PlayerCharacter::GetSingleton();
			const auto ui = RE::UI::GetSingleton();
			if (!pc || !pc->Get3D() || !ui || g_pending || g_menu || Scene::PlayerThreadRunning() ||
				ui->GameIsPaused() || ui->IsMenuOpen(RE::DialogueMenu::MENU_NAME) ||
				RE::MessageBoxMenu::GetQueueSize() != 0) return false;
			return std::ranges::none_of(ui->menuStack, [](const auto& menu) {
				return menu && (menu->PausesGame() || menu->UsesCursor() || menu->UsesMenuContext() || menu->Modal());
			});
		}

		void PollStartMessages(std::uint64_t a_generation)
		{
			const auto tasks = SKSE::GetTaskInterface();
			if (!tasks || g_startMessagePollQueued || g_startMessages.empty()) return;
			g_startMessagePollQueued = true;
			auto poll = g_events.Guard(a_generation, [a_generation]() {
				g_startMessagePollQueued = false;
				if (!g_startMessages.empty() && CanOpenGameplayMessage()) {
					auto show = std::move(g_startMessages.front());
					g_startMessages.pop_front();
					show();
				}
				PollStartMessages(a_generation);
			});
			std::thread([tasks, poll = std::move(poll)]() mutable {
				std::this_thread::sleep_for(std::chrono::milliseconds(200));
				tasks->AddTask(std::move(poll));
			}).detach();
		}

		void QueueRefusalMessage(std::string a_text, std::uint64_t a_generation)
		{
			// Queue the native equivalent of Debug.MessageBox on the game thread. A Papyrus
			// dispatch could run after the player opens another menu.
			g_startMessages.push_back([text = std::move(a_text)]() { RE::DebugMessageBox(text.c_str()); });
			PollStartMessages(a_generation);
		}

		class AcknowledgeReply : public RE::IMessageBoxCallback
		{
		public:
			explicit AcknowledgeReply(std::function<void()> a_continue) : _continue(std::move(a_continue)) {}

			void operator()(std::uint8_t a_button) override
			{
				if (a_button == 0 && _continue) std::exchange(_continue, nullptr)();
			}

		private:
			std::function<void()> _continue;
		};

		void QueueReply(std::string a_text, std::uint64_t a_generation, std::function<bool()> a_validate,
			std::function<void()> a_continue)
		{
			g_startMessages.push_back([text = std::move(a_text), a_generation,
					validate = std::move(a_validate), next = std::move(a_continue)]() {
				if (!validate()) return;
				// Wait until the reply box is closed before showing the story/location choice.
				auto continueWhenClosed = g_events.Guard(a_generation, [a_generation, validate, next]() {
					g_startMessages.push_front([validate, next]() { if (validate()) next(); });
					PollStartMessages(a_generation);
				});
				const RE::BSTSmartPointer<RE::IMessageBoxCallback> callback{ new AcknowledgeReply(continueWhenClosed) };
				RE::BSTArray<RE::BSString> buttons;
				buttons.emplace_back("$OK");
				if (!RE::MessageBoxMenu::Create(RE::BSString(text.c_str()), callback, 0, RE::WARNING_TYPES::kDefault,
						RE::UI_DEPTH_PRIORITY::kMessage, buttons)) {
					logger::warn("quests: the story's reply box could not open");
					continueWhenClosed();
				}
			});
			PollStartMessages(a_generation);
		}

		bool IsTalkStart(const StartDef& a_start)
		{
			return !a_start.interact && a_start.on.empty();
		}

		std::string RefusalLine(const StartDef& a_start, std::string_view a_name, const std::string& a_reason = {})
		{
			const std::string text = a_start.refuse.empty() ? "Not now." : a_start.refuse;
			const auto reason = a_start.refuse.empty() && !a_reason.empty() && a_reason != "busy" ? " (" + a_reason + ")" : "";
			return a_name.empty() ? text + reason : fmt::format("{}: {}{}", a_name, text, reason);
		}

		void RefuseStart(const StartDef& a_start, std::string_view a_name,
			const std::string& a_reason, std::uint64_t a_generation)
		{
			if (!a_start.on.empty()) return;
			if (a_start.interact && !a_start.dialogueRefusals) Notify(RefusalLine(a_start, a_name, a_reason));
			else if (a_start.interact) QueueRefusalMessage(RefusalLine(a_start, {}), a_generation);
			else QueueRefusalMessage(RefusalLine(a_start, a_name, a_reason), a_generation);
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

		// a quest runs (Papyrus IsRunning): its enabled flag. CommonLib's TESQuest::IsRunning() is true for a quest that
		// never started (it only checks that the quest isn't stopping), so it can't tell "not started" from "running"
		bool Running(const RE::TESQuest* a_q)
		{
			return a_q && a_q->IsEnabled() && !a_q->IsStopping();
		}

		void SyncPowers(const QuestDef& a_def);

		void Sync(const QuestDef& a_def)
		{
			SyncPowers(a_def);
			const auto q = RE::TESForm::LookupByID<RE::TESQuest>(a_def.form);
			if (!q || !Running(q)) return;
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

		// "Plugin.esp|0376E9" -> the runtime form id, or 0
		RE::FormID ResolveId(const std::string& a_id)
		{
			const auto bar = a_id.find('|');
			return bar == std::string::npos ? 0 : Resolve(a_id.substr(bar + 1), a_id.substr(0, bar));
		}

		// a quest with startsAfter: it starts at its first stage once every quest it names is at its stage, and only
		// once (not while it runs, not after it ran)
		void CheckAfter(const QuestDef& a_def)
		{
			if (a_def.after.empty() || a_def.stages.empty()) return;
			const auto q = RE::TESForm::LookupByID<RE::TESQuest>(a_def.form);
			if (!q || Running(q) || q->IsCompleted() || q->GetCurrentStageID() != 0) return;
			std::string why;
			for (const auto& [id, cmps] : a_def.after) {
				const auto other = RE::TESForm::LookupByID<RE::TESQuest>(id);
				if (!other) return;
				const auto stage = static_cast<std::int32_t>(other->GetCurrentStageID());
				for (const auto& c : cmps.is_array() ? cmps : json::array({ cmps }))
					if (!Compare(stage, c)) return;
				why += (why.empty() ? "" : ", ") + std::string(other->GetFormEditorID()) + " at stage " + std::to_string(stage);
			}
			SetStage(q, a_def.stages.front(), "starts after " + why);
		}

		// onEnd.globals: { "<plugin>|<6 hex>": 5 | "+1" | "-1" | "days+3" }
		void SetGlobals(const json& a_globals, const std::string& a_who)
		{
			for (const auto& [id, v] : a_globals.items()) {
				const auto g = RE::TESForm::LookupByID<RE::TESGlobal>(ResolveId(id));
				if (!g) {
					logger::warn("quests: start '{}': global {} is not in the game (is its mod enabled?)", a_who, id);
					continue;
				}
				float to = g->value;
				if (v.is_number()) to = v.get<float>();
				else if (v.is_string()) {
					auto s = v.get<std::string>();
					std::erase_if(s, [](unsigned char c) { return std::isspace(c); });
					float base = g->value;
					if (s.rfind("days", 0) == 0) {
						const auto cal = RE::Calendar::GetSingleton();
						base = cal ? cal->GetDaysPassed() : 0.0f;
						s = s.substr(4);
					}
					try {
						to = base + std::stof(s);
					} catch (...) {
						logger::warn("quests: start '{}': global {}: '{}' is not a change", a_who, id, v.get<std::string>());
						continue;
					}
				}
				logger::info("quests: start '{}': global {} {} -> {}", a_who, id, g->value, to);
				g->value = to;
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

		// a quest actor of one character, loaded near the player: its placed reference, else the actor of its base NPC
		RE::Actor* ActorOf(const std::string& a_pack, const std::string& a_key)
		{
			const auto d = Snapshot();
			const auto npcDef = d->npcs.Find(a_pack + ":" + a_key);
			if (!npcDef) return nullptr;
			const auto& id = npcDef->ref.empty() ? npcDef->id : npcDef->ref;
			const auto bar = id.find('|');
			if (bar == std::string::npos) return nullptr;
			const auto base = RE::TESForm::LookupByID(Resolve(id.substr(bar + 1), id.substr(0, bar)));
			if (!base) return nullptr;
			if (const auto a = base->As<RE::Actor>()) return a;
			const auto npc = base->As<RE::TESNPC>();
			const auto pl = RE::ProcessLists::GetSingleton();
			if (!npc || !pl) return nullptr;
			for (auto& h : pl->highActorHandles)
				if (const auto a = h.get().get(); a && a->GetActorBase() == npc) return a;
			return nullptr;
		}

		// Papyrus <form>.<fn>(args) on any form (an actor), with a callback on the game thread
		template <class T, class... Args>
		bool CallMethod(T* a_form, const char* a_fn, Then a_then, Args... a_args)
		{
			const auto vm = RE::BSScript::Internal::VirtualMachine::GetSingleton();
			if (!vm || !a_form) return false;
			Var v;
			v.Pack(a_form);
			auto obj = v.GetObject();
			if (!obj) return false;
			RE::BSTSmartPointer<RE::BSScript::IStackCallbackFunctor> cb{ new Callback(std::move(a_then)) };
			const auto args = RE::MakeFunctionArguments(std::move(a_args)...);
			return vm->DispatchMethodCall(obj, a_fn, args, cb);
		}

		// a cooldown ends with the story: the start's global becomes the day it is ready again (its conditions compare
		// it with GameDaysPassed), or never for "once"
		void StartCooldown(const StartDef& a_s)
		{
			if (!a_s.cooldown) return;
			const auto g = RE::TESForm::LookupByID<RE::TESGlobal>(a_s.cooldown);
			const auto cal = RE::Calendar::GetSingleton();
			if (!g || !cal) return;
			g->value = a_s.cooldownHours < 0.0f ? 1.0e9f : cal->GetDaysPassed() + a_s.cooldownHours / 24.0f;
			logger::info("quests: start '{}' ({} / {}): {}", a_s.id, a_s.pack, a_s.quest,
				a_s.cooldownHours < 0.0f ? std::string("only once: it won't show again") : fmt::format("rests until day {:.2f}", g->value));
		}

		constexpr std::int32_t kAffectionMax = 100;
		const char* RankWords(std::int32_t a_rank)
		{
			switch (a_rank) {
			case 1: return "your friend";
			case 2: return "your confidant";
			case 3: return "your ally";
			case 4: return "your lover";
			default: return "an acquaintance";
			}
		}

		// the vanilla relationship rank follows the affection: raised to the rank the value reaches; lowered only when
		// the author allows it (another mod or the game may have set a higher one)
		void FollowRelationship(const AffectionDef& a_def, RE::Actor* a_actor, std::int32_t a_value)
		{
			if (a_def.ranks.empty() || !a_actor) return;
			std::int32_t want = 0;
			for (const auto& [need, rank] : a_def.ranks)
				if (a_value >= need) want = std::max(want, rank);
			const auto pc = RE::PlayerCharacter::GetSingleton();
			if (!pc) return;
			const auto handle = a_actor->GetHandle();
			const auto def = a_def;
			const bool ok = CallMethod(a_actor, "GetRelationshipRank", [handle, def, want](const Var& r) {
				const auto cur = r.IsInt() ? r.GetSInt() : 0;
				const auto a = handle.get();
				const auto player = RE::PlayerCharacter::GetSingleton();
				if (!a || !player || want == cur || (want < cur && !def.lower)) return;
				CallMethod(a.get(), "SetRelationshipRank", nullptr, static_cast<RE::Actor*>(player), want);
				logger::info("quests: {}'s relationship rank with the player: {} -> {}", def.name, cur, want);
				if (!def.quiet && want > cur) Notify(std::string(a->GetDisplayFullName()) + " is " + RankWords(want) + " now.");
			},
				static_cast<RE::Actor*>(pc));
			if (!ok) logger::warn("quests: Actor.GetRelationshipRank could not be called");
		}

		// onEnd.affection: { "<actor key>": "+1" | "-1" | 3 }. The value is the actor's rank in the affection faction (0 to
		// 100; not in it = 0). a_actor: the start's actor (one of "anyone of a kind" too); other keys are found near.
		void ApplyAffection(const StartDef& a_s, const json& a_changes, RE::Actor* a_actor)
		{
			const auto d = Snapshot();
			for (const auto& [k, v] : a_changes.items()) {
				const auto it = d->affection.find(a_s.pack + "|" + k);
				const auto faction = it == d->affection.end() ? nullptr : RE::TESForm::LookupByID<RE::TESFaction>(it->second.faction);
				if (!faction) {
					logger::warn("quests: start '{}': {} has no affection faction in the plugin (export it again)", a_s.id, k);
					continue;
				}
				RE::Actor* who = k == a_s.npc && a_actor ? a_actor : ActorOf(a_s.pack, k);
				if (!who) {
					logger::info("quests: start '{}': {} is not near: affection unchanged", a_s.id, k);
					continue;
				}
				const bool in = who->IsInFaction(faction);
				const std::int32_t was = in ? std::max(0, static_cast<std::int32_t>(who->GetFactionRank(faction, false))) : 0;
				std::int32_t now = was;
				if (v.is_number_integer()) now = v.get<std::int32_t>();
				else if (v.is_string()) {
					try {
						now = was + std::stoi(v.get<std::string>());   // "+1" / "-2"
					} catch (...) {
						continue;
					}
				}
				now = std::clamp(now, 0, kAffectionMax);
				if (!in) who->AddToFaction(faction, static_cast<std::int8_t>(now));
				else if (now != was && !CallMethod(who, "SetFactionRank", nullptr, faction, now)) {
					logger::warn("quests: Actor.SetFactionRank could not be called");
					continue;
				}
				logger::info("quests: start '{}': {}'s affection {} -> {}", a_s.id, who->GetDisplayFullName(), was, now);
				if (now != was && !it->second.quiet) Notify(std::string(who->GetDisplayFullName()) + (now > was ? " liked that." : " didn't like that."));
				FollowRelationship(it->second, who, now);
			}
		}

		// a_actor: the start's actor (the speaker, the one the spell or prompt was on), when known
		// another mod's quest stage after a story: its stage often starts that mod's own OStim scene, which can't start
		// while ours ends, so it waits until the player and the actor are out of every OStim thread (up to 15 s)
		void SetTheirStageSoon(RE::FormID a_quest, std::uint16_t a_stage, RE::ActorHandle a_actor, std::string a_why,
			std::uint64_t a_generation, int a_left = 30)
		{
			const auto player = RE::PlayerCharacter::GetSingleton();
			const auto actor = a_actor.get();
			const bool retry = a_left > 0 && ((player && Scene::InAnyThread(player)) || (actor && Scene::InAnyThread(actor.get())));
			// Even when the actors are free, give OStim a moment to finish releasing them.
			auto task = g_events.Guard(a_generation, [a_quest, a_stage, a_actor, why = std::move(a_why), a_generation, a_left, retry]() mutable {
				if (retry) SetTheirStageSoon(a_quest, a_stage, a_actor, std::move(why), a_generation, a_left - 1);
				else SetStage(RE::TESForm::LookupByID<RE::TESQuest>(a_quest), a_stage, why);
			});
			std::thread([retry, task = std::move(task)]() mutable {
				std::this_thread::sleep_for(std::chrono::milliseconds(retry ? 500 : 1000));
				if (const auto tasks = SKSE::GetTaskInterface()) tasks->AddTask(std::move(task));
			}).detach();
		}

		// a_endBeat: the beat the story ended on; a start's endings[a_endBeat] adds to (and overrides) its onEnd
		json ApplyEnd(const StartDef& a_s, RE::Actor* a_actor = nullptr, const std::string& a_endBeat = {})
		{
			const auto d = Snapshot();
			json e = a_s.onEnd.is_object() ? a_s.onEnd : json::object();
			const auto end = a_s.endings.find(a_s.endingIds.Resolve(a_endBeat));
			if (!a_endBeat.empty() && end != a_s.endings.end() && end->is_object()) {
				for (const auto& [k, v] : end->items()) {
					if (v.is_object() && e.contains(k) && e[k].is_object()) e[k].update(v);
					else e[k] = v;
				}
				logger::info("quests: start '{}': the story ended on '{}': its ending adds {}", a_s.id, a_endBeat, end->dump());
			}
			logger::info("quests: start '{}' ({} / {}): applying its end {}", a_s.id, a_s.pack, a_s.quest, e.dump());
			StartCooldown(a_s);
			if (e.contains("affection") && e["affection"].is_object()) ApplyAffection(a_s, e["affection"], a_actor);
			if (e.contains("flags") && e["flags"].is_object()) Scripts::ApplySets(e["flags"]);
			if (e.contains("globals") && e["globals"].is_object()) SetGlobals(e["globals"], a_s.id);
			const auto quest = [&](const std::string& a_key) -> RE::TESQuest* {
				const auto it = d->keys.find(a_s.pack + "|" + a_key);
				return it == d->keys.end() ? nullptr : RE::TESForm::LookupByID<RE::TESQuest>(it->second);
			};
			if (e.contains("stage") && e["stage"].is_number_integer()) SetStage(quest(a_s.quest), static_cast<std::uint16_t>(e["stage"].get<int>()), "after start '" + a_s.id + "'");
			if (e.contains("quests") && e["quests"].is_object())
				for (const auto& [k, v] : e["quests"].items()) {
					if (!v.is_number_integer()) continue;
					const auto stage = static_cast<std::uint16_t>(v.get<int>());
					if (k.find('|') == std::string::npos) {
						SetStage(quest(k), stage, "after start '" + a_s.id + "'");
						continue;
					}
					// another mod's quest ("Their.esp|504852")
					const auto other = ResolveId(k);
					if (!RE::TESForm::LookupByID<RE::TESQuest>(other)) {
						logger::warn("quests: start '{}': {} is not a quest in the game (is that mod enabled?): its stage is not set", a_s.id, k);
						continue;
					}
					if (const auto generation = g_events.Capture())
						SetTheirStageSoon(other, stage, a_actor ? a_actor->GetHandle() : RE::ActorHandle(),
							"after start '" + a_s.id + "' (" + k + ")", *generation);
				}
			if (e.value("complete", false))
				if (const auto q = quest(a_s.quest); q && !CallQuest(q, "CompleteQuest")) logger::warn("quests: Quest.CompleteQuest could not be called");
			if (e.contains("transform") && e["transform"].is_object()) {
				const auto& t = e["transform"];
				const auto who = ActorOf(a_s.pack, t.value("npc", std::string()));
				if (!who) logger::info("quests: start '{}': {} is not near: no transform", a_s.id, t.value("npc", std::string()));
				// the story's scene is still ending: the turn waits until the actor is out of it
				else Transform::TurnSoon(who->GetHandle(), t.value("into", std::string()), t.value("back", false), t.contains("requires") ? t["requires"] : json::object());
			}
			if (e.contains("turnBack"))
				for (const auto& k : e["turnBack"].is_array() ? e["turnBack"] : json::array({ e["turnBack"] }))
					if (k.is_string()) Transform::TurnBack(ActorOf(a_s.pack, k.get<std::string>()), "a Turn back effect");
			return a_endBeat.empty() ? json::object() : RunResult::Flags(e);
		}

		// a story for the player alone (one slot in its pairing): it plays without the actor (a fallback such as "the
		// dog stays in the lines")
		bool Solo(const std::string& a_story)
		{
			const auto sc = Scripts::Get(Scripts::Story(a_story));
			if (!sc.is_object() || !sc.contains("pairing")) return false;
			const auto& p = sc["pairing"];
			return (p.is_string() && p.get<std::string>().size() == 1) || (p.is_array() && p.size() == 1);
		}

		std::vector<RE::Actor*> CastWith(const std::string& a_story, RE::Actor* a_actor)
		{
			if (!a_actor) return {};
			return ResolveQuestCast(Scripts::Get(Scripts::Story(a_story)), a_actor, Characters::IdOf(a_actor),
				[](const std::string& a_id, float a_radius) -> RE::Actor* {
					const auto found = Scripts::NearbyCharacters({ a_id }, a_radius);
					return found.empty() ? nullptr : found.front();
				});
		}

		// plays one story with the actor (and the rest of its cast near) or alone: OStimVN.StartScript; its end applies
		// the start's end effects
		void Play(const StartDef& a_s, const std::string& a_story, bool a_solo, RE::ActorHandle a_actor,
			std::uint64_t a_generation, std::shared_ptr<EventLaunch> a_launch,
			const std::vector<RE::Actor*>* a_exact = nullptr)
		{
			if (!g_events.Accept(a_generation)) return;
			const auto actor = a_actor.get();
			const auto talk = IsTalkStart(a_s);
			const std::string_view who = actor ? actor->GetDisplayFullName() : "";
			if (g_pending || (talk && !actor)) {
				if (talk) RefuseStart(a_s, who, {}, a_generation);
				return;
			}
			logger::info("quests: '{}' ({} / {}): starting story {}{}", a_s.id, a_s.pack, a_s.quest, a_story, a_solo ? " (the player alone)" : "");
			const auto actors = a_exact ? *a_exact : a_solo ? std::vector<RE::Actor*>{} : CastWith(a_story, actor.get());
			const auto run = Scripts::NewRunId();
			g_pending = Pending{ { run, a_story }, a_s.info, a_actor, {}, a_generation, talk ? RefusalLine(a_s, who) : "" };
			const bool ok = CallStatic("OStimVN", "StartQuestScript", [run, a_story, a_launch](const Var& t) {
				if (!g_pending || g_pending->launch.run != run) return;
				const auto thread = t.IsInt() ? t.GetSInt() : -1;
				if (thread < 0) {
					logger::warn("quests: story {} did not start (OStimVN.log above says why)", a_story);
					FailRun(run);
				}
			},
				RE::BSFixedString(a_story), actors, RE::BSFixedString(run));
			if (!ok) {
				logger::error("quests: OStimVN.StartQuestScript could not be called (is Scripts/OStimVN.pex installed?)");
				FailRun(run);
			}
		}

		template <class T>
		T* FollowForm(RE::FormID a_local)
		{
			const auto dh = RE::TESDataHandler::GetSingleton();
			const auto form = dh ? dh->LookupForm(a_local, "OStimVN.esp") : nullptr;
			return form ? form->As<T>() : nullptr;
		}

		bool OffersFollow(const StartDef& a_start)
		{
			return Follow::OffersChoice(GetSettings().followMe, a_start.follow, IsTalkStart(a_start)) &&
				FollowForm<RE::TESQuest>(kFollowQuest) && FollowForm<RE::BGSMessage>(kFollowMessage);
		}

		bool RefuseFollowConflict(const StartDef& a_start, std::uint64_t a_generation)
		{
			if ((!g_escort && !g_where) || !OffersFollow(a_start)) return false;
			QueueRefusalMessage(g_escort ? "Speak to the person following you to finish or cancel the previous plan." :
				"Finish or cancel the previous story's location choice first.", a_generation);
			return true;
		}

		const StartDef* MeetingStart(const Data& a_data, const Meeting& a_meeting)
		{
			const auto it = a_data.starts.find(a_meeting.info);
			if (it == a_data.starts.end() || it->second.interact || !it->second.on.empty() ||
				std::ranges::find(it->second.stories, a_meeting.story) == it->second.stories.end()) return nullptr;
			return &it->second;
		}

		void RefuseMeeting(const StartDef* a_start, RE::Actor* a_actor, std::uint64_t a_generation,
			const std::string& a_reason = {})
		{
			if (a_start) RefuseStart(*a_start, a_actor ? a_actor->GetDisplayFullName() : "", a_reason, a_generation);
			else QueueRefusalMessage("The story is unavailable here.", a_generation);
		}

		bool TopicAllows(const Data& a_data, const StartDef& a_start, RE::Actor* a_speaker)
		{
			const auto it = a_data.keys.find(a_start.pack + "|" + a_start.quest);
			if (it == a_data.keys.end() || !a_speaker || a_speaker->IsDead() || a_speaker->IsInCombat()) return false;
			const auto quest = RE::TESForm::LookupByID<RE::TESQuest>(it->second);
			const auto info = RE::TESForm::LookupByID<RE::TESTopicInfo>(a_start.info);
			return Running(quest) && info && info->objConditions.IsTrue(a_speaker, RE::PlayerCharacter::GetSingleton());
		}

		// Stop only our quest. Skyrim releases its aliases and returns each actor to their usual packages.
		// This also cleans up aliases kept by a save made while following.
		void StopFollowing(const char* a_notice = nullptr)
		{
			g_escort.reset();
			const auto q = FollowForm<RE::TESQuest>(kFollowQuest);
			if (Running(q)) q->Stop();
			if (a_notice) Notify(a_notice);
		}

		bool DialogueOpen()
		{
			const auto ui = RE::UI::GetSingleton();
			return ui && ui->IsMenuOpen(RE::DialogueMenu::MENU_NAME);
		}

		bool MeetingBusy()
		{
			const auto player = RE::PlayerCharacter::GetSingleton();
			return !player || player->IsDead() || player->IsInCombat() || Scene::PlayerThreadRunning() || g_pending || g_menu;
		}

		bool InDialogueScene(const RE::Actor* a_actor)
		{
			if (!a_actor) return false;
			const auto package = a_actor->GetCurrentPackage();
			return a_actor->GetCurrentScene() ||
				a_actor->GetActorRuntimeData().boolBits.any(RE::Actor::BOOL_BITS::kForceGreetingPlayer) ||
				(package && package->procedureType.get() == RE::PACKAGE_PROCEDURE_TYPE::kGreet);
		}

		const OverlayLanguage::FollowText& FollowText()
		{
			const auto game = RE::GetINISetting("sLanguage:General");
			const auto name = game && game->GetType() == RE::Setting::Type::kString ? game->GetString() : nullptr;
			return OverlayLanguage::FollowStrings(PageSettings().value("lang", "auto"), FoldId(name ? name : ""));
		}

		void RefusePlace(const Meeting& a_meeting, std::string_view a_reason, const StartDef* a_start = nullptr)
		{
			const auto& text = FollowText();
			const auto hint = OverlayLanguage::FollowHint(text, a_reason);
			const auto speaker = a_meeting.speaker.get();
			std::string message = a_start && !a_start->refuse.empty() && speaker ?
				fmt::format("{}: {}", speaker->GetDisplayFullName(), a_start->refuse) : text.unavailable;
			message += "\n\n";
			message += hint == text.findFurniture ? fmt::format(fmt::runtime(hint), a_reason.substr(3)) : std::string(hint);
			logger::info("quests: follow place for '{}' refused: {}", a_meeting.story, a_reason);
			QueueRefusalMessage(std::move(message), a_meeting.generation);
		}

		bool Within(RE::Actor* a_actor, RE::PlayerCharacter* a_player, float a_distance)
		{
			const auto world = a_player->GetWorldspace();
			return a_actor->GetWorldspace() == world && (world || a_actor->GetParentCell() == a_player->GetParentCell()) &&
				a_actor->GetDistance(a_player) <= a_distance;
		}

		std::optional<std::vector<RE::Actor*>> MeetingActors(const Meeting& a_meeting)
		{
			std::vector<RE::Actor*> actors;
			if (a_meeting.actors.empty()) return actors;  // solo story
			const auto speaker = a_meeting.speaker.get();
			const auto available = CastWith(a_meeting.story, speaker.get());
			// Recheck the remembered cast at the current place. Keep their original order and references.
			for (const auto& handle : a_meeting.actors) {
				const auto actor = handle.get();
				if (!actor || actor->IsDead() || actor->IsDisabled() || actor->IsInCombat() ||
					std::ranges::find(available, actor.get()) == available.end()) return std::nullopt;
				actors.push_back(actor.get());
			}
			return actors;
		}

		bool FollowCastBusy(const Meeting& a_meeting)
		{
			return std::ranges::any_of(a_meeting.actors, [](const auto& a_handle) {
				const auto actor = a_handle.get();
				return actor && (actor->IsInCombat() || InDialogueScene(actor.get()));
			});
		}

		void BeginFollowing(Meeting a_meeting, const std::vector<RE::Actor*>& a_actors)
		{
			const auto q = FollowForm<RE::TESQuest>(kFollowQuest);
			const auto cal = RE::Calendar::GetSingleton();
			const auto speaker = a_meeting.speaker.get();
			if (!q || !cal || !speaker || q->IsStopping() || (!Running(q) && !q->Start())) {
				QueueRefusalMessage("They cannot follow you right now.", a_meeting.generation);
				return;
			}
			// Alias 0 is the speaker. Other aliases have the same package without the dialogue.
			std::vector<RE::Actor*> followers{ speaker.get() };
			for (auto* actor : a_actors)
				if (actor != speaker.get()) followers.push_back(actor);
			for (std::uint32_t i = 0; i < followers.size(); ++i) {
				q->ForceRefIntoAlias(i, followers[i]);
				if (q->GetAliasedRef(i).get().get() != followers[i]) {
					StopFollowing();
					QueueRefusalMessage("They cannot follow you right now.", a_meeting.generation);
					return;
				}
				followers[i]->EvaluatePackage();
			}
			g_escort.emplace(Escort{ std::move(a_meeting), Follow::Progress{ cal->GetDaysPassed() } });
		}

		void ShowWhere()
		{
			if (!g_where || g_whereShowing || DialogueOpen()) return;
			auto meeting = *g_where;
			const auto say = FollowForm<RE::BGSMessage>(kFollowMessage);
			if (!g_events.Accept(meeting.generation)) {
				g_where.reset();
				return;
			}
			if (MeetingBusy() || !say) {
				g_where.reset();
				QueueRefusalMessage("The story's location choice could not open.", meeting.generation);
				return;
			}
			if (!CanOpenGameplayMessage()) return;
			g_whereShowing = true;
			if (!CallMethod(say, "Show", [meeting](const Var& a_result) {
					if (!g_events.Accept(meeting.generation) || !g_where || g_where->token != meeting.token) return;
					g_where.reset();
					g_whereShowing = false;
					const auto action = Follow::Choice(a_result.IsInt() ? a_result.GetSInt() : -1);
					if (action == Follow::Action::cancel) return;
					const auto data = Snapshot();
					const auto start = MeetingStart(*data, meeting);
					const auto speaker = meeting.speaker.get();
					const auto actors = MeetingActors(meeting);
					if (MeetingBusy() || !start || !TopicAllows(*data, *start, speaker.get()) || !actors) {
						RefuseMeeting(start, speaker.get(), meeting.generation);
						return;
					}
					if (action == Follow::Action::start)
						Play(*start, meeting.story, actors->empty(), meeting.speaker, meeting.generation, {}, &*actors);
					else if (RefuseFollowConflict(*start, meeting.generation)) return;
					else if (OffersFollow(*start))
						BeginFollowing(meeting, *actors);
					else RefuseMeeting(start, speaker.get(), meeting.generation);
				}, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f)) {
				g_where.reset();
				g_whereShowing = false;
				QueueRefusalMessage("The story's location choice could not open.", meeting.generation);
			}
		}

		void PlayOrOfferFollow(const StartDef& a_start, const std::string& a_story, bool a_solo, RE::ActorHandle a_speaker,
			std::uint64_t a_generation, std::shared_ptr<EventLaunch> a_launch)
		{
			if (!OffersFollow(a_start)) {
				Play(a_start, a_story, a_solo, a_speaker, a_generation, std::move(a_launch));
				return;
			}
			if (RefuseFollowConflict(a_start, a_generation)) return;
			Meeting meeting{ ++g_meetingToken, a_generation, a_start.info, a_story, a_speaker, {} };
			if (!a_solo)
				for (auto* actor : CastWith(a_story, a_speaker.get().get())) meeting.actors.push_back(actor->GetHandle());
			g_where = std::move(meeting);
			ShowWhere();
		}

		void TryPlace()
		{
			if (!g_escort || !g_escort->placeRequested || DialogueOpen()) return;
			g_escort->placeRequested = false;
			if (g_escort->checking) return;
			const auto meeting = g_escort->meeting;
			const auto data = Snapshot();
			const auto start = MeetingStart(*data, meeting);
			const auto speaker = meeting.speaker.get();
			const auto actors = MeetingActors(meeting);
			if (!start || !GetSettings().followMe || !start->follow) {
				StopFollowing();
				QueueRefusalMessage("The plan to start the story was canceled.", meeting.generation);
				return;
			}
			if (MeetingBusy() || InDialogueScene(RE::PlayerCharacter::GetSingleton()) || InDialogueScene(speaker.get()) || FollowCastBusy(meeting)) {
				RefusePlace(meeting, "busy", start);
				return;
			}
			if (!TopicAllows(*data, *start, speaker.get()) || !actors) {
				RefusePlace(meeting, actors ? "condition" : "nearby", start);
				return;
			}
			g_escort->checking = true;
			if (!CallStatic("OStimVNQuestPreflight", "CheckStart", [meeting](const Var& a_result) {
					if (!g_events.Accept(meeting.generation) || !g_escort || g_escort->meeting.token != meeting.token) return;
					g_escort->checking = false;
					const auto current = Snapshot();
					const auto picked = MeetingStart(*current, meeting);
					const auto actor = meeting.speaker.get();
					const auto cast = MeetingActors(meeting);
					if (MeetingBusy() || DialogueOpen() || InDialogueScene(RE::PlayerCharacter::GetSingleton()) ||
						InDialogueScene(actor.get()) || FollowCastBusy(meeting)) {
						RefusePlace(meeting, "busy", picked);
						return;
					}
					if (!picked || !picked->follow || !GetSettings().followMe || !TopicAllows(*current, *picked, actor.get()) || !cast) {
						RefusePlace(meeting, cast ? "condition" : "nearby", picked);
						return;
					}
					const auto reason = a_result.IsString() ? FoldId(a_result.GetString()) : "invalid";
					if (!reason.empty()) {
						RefusePlace(meeting, reason, picked);
						return;
					}
					StopFollowing();
					Play(*picked, meeting.story, cast->empty(), meeting.speaker, meeting.generation, {}, &*cast);
				}, RE::BSFixedString(meeting.story), *actors)) {
				g_escort->checking = false;
				RefusePlace(meeting, "invalid", start);
			}
		}

		void FollowAction(std::uint64_t a_token, Follow::Action a_action)
		{
			if (!g_escort || g_escort->meeting.token != a_token) return;
			if (a_action == Follow::Action::start) {
				g_escort->placeRequested = true;
				TryPlace();
			} else if (a_action == Follow::Action::cancel) {
				StopFollowing();
			}
		}

		struct NpcActivate
		{
			static inline REL::Relocation<bool(RE::TESNPC*, RE::TESObjectREFR*, RE::TESObjectREFR*,
				std::uint8_t, RE::TESBoundObject*, std::int32_t)> original;

			static bool Thunk(RE::TESNPC* a_npc, RE::TESObjectREFR* a_target, RE::TESObjectREFR* a_activator,
				std::uint8_t a_activation, RE::TESBoundObject* a_object, std::int32_t a_count);
		};

		void ApplyFollowReply()
		{
			const auto ui = RE::UI::GetSingleton();
			if (!g_followReply || !ui || ui->IsMenuOpen(RE::MessageBoxMenu::MENU_NAME)) return;
			const auto reply = *std::exchange(g_followReply, std::nullopt);
			if (!g_events.Accept(reply.generation)) return;
			if (reply.action != Follow::Action::talk) {
				FollowAction(reply.token, reply.action);
				return;
			}

			// Resume the original activation of this actor, even if the follow ended while the box was open.
			// Calling the saved vfunc skips our own menu and avoids firing a second activation event.
			const auto player = RE::PlayerCharacter::GetSingleton();
			const auto actor = reply.speaker.get();
			const auto npc = RE::TESForm::LookupByID<RE::TESNPC>(reply.npc);
			const auto object = reply.object ? RE::TESForm::LookupByID<RE::TESBoundObject>(reply.object) : nullptr;
			if (!player || !actor || !npc || (reply.object && !object) || player->IsDead() || actor->IsDead() ||
				actor->IsDisabled() || !actor->Is3DLoaded() || ui->GameIsPaused() || DialogueOpen() || InDialogueScene(player) ||
				InDialogueScene(actor.get()) || !Within(actor.get(), player, Follow::kLostDistance)) return;
			NpcActivate::original(npc, actor.get(), player, reply.activation, object, reply.count);
		}

		class FollowMenuCallback : public RE::IMessageBoxCallback
		{
		public:
			explicit FollowMenuCallback(FollowReply a_reply) : _reply(a_reply) {}

			void operator()(std::uint8_t a_button) override
			{
				auto reply = _reply;
				reply.action = Follow::MenuChoice(a_button);
				SKSE::GetTaskInterface()->AddTask(g_events.Guard(reply.generation, [reply]() {
					g_followReply = reply;
					ApplyFollowReply();
				}));
			}

		private:
			FollowReply _reply;
		};

		bool NpcActivate::Thunk(RE::TESNPC* a_npc, RE::TESObjectREFR* a_target, RE::TESObjectREFR* a_activator,
			std::uint8_t a_activation, RE::TESBoundObject* a_object, std::int32_t a_count)
		{
			const auto player = RE::PlayerCharacter::GetSingleton();
			const auto actor = a_target ? a_target->As<RE::Actor>() : nullptr;
			const auto main = RE::Main::GetSingleton();
			if (player && a_activator == player && actor && main && main->GetMainRuntimeData().threadID == GetCurrentThreadId() &&
				g_escort && g_escort->meeting.speaker == actor->GetHandle() && GetSettings().followMe &&
				g_events.Accept(g_escort->meeting.generation) && !FollowCastBusy(g_escort->meeting) &&
				!actor->IsDead() && !actor->IsDisabled() && !actor->IsInCombat() && actor->CanTalkToPlayer() &&
				!(player->IsSneaking() && actor->CanPickpocket()) && !InDialogueScene(player) && !InDialogueScene(actor) &&
				Running(FollowForm<RE::TESQuest>(kFollowQuest)) && !g_where && !g_followReply && !MeetingBusy() &&
				CanOpenGameplayMessage()) {
				const auto& meeting = g_escort->meeting;
				const auto& text = FollowText();
				RE::BSTArray<RE::BSString> buttons;
				for (const auto label : text.buttons) buttons.emplace_back(label);
				RE::BSTSmartPointer<RE::IMessageBoxCallback> callback{ new FollowMenuCallback({
					meeting.token, meeting.generation, meeting.speaker, a_npc->GetFormID(),
					a_object ? a_object->GetFormID() : 0, a_activation, a_count
				}) };
				if (RE::MessageBoxMenu::Create(RE::BSString(text.title), callback, 0,
						RE::WARNING_TYPES::kDefault, RE::UI_DEPTH_PRIORITY::kMessage, buttons)) return true;
			}
			return original(a_npc, a_target, a_activator, a_activation, a_object, a_count);
		}

		void CheckFollowing()
		{
			if (!g_escort) return;
			const auto cal = RE::Calendar::GetSingleton();
			const auto player = RE::PlayerCharacter::GetSingleton();
			const auto q = FollowForm<RE::TESQuest>(kFollowQuest);
			if (!cal || !player || !player->GetParentCell() || !q) return;
			const auto ui = RE::UI::GetSingleton();
			if (ui && (ui->IsMenuOpen(RE::LoadingMenu::MENU_NAME) || ui->IsMenuOpen(RE::SleepWaitMenu::MENU_NAME))) return;
			bool separated = false;
			bool unavailable = !Running(q);
			bool combat = false;
			const auto check = [&](const RE::ActorHandle& a_handle) {
				const auto actor = a_handle.get();
				if (!actor || actor->IsDead() || actor->IsDisabled()) { unavailable = true; return; }
				combat = combat || actor->IsInCombat();
				separated = separated || !Within(actor.get(), player, Follow::kLostDistance);
			};
			check(g_escort->meeting.speaker);
			for (const auto& actor : g_escort->meeting.actors) check(actor);
			if (!GetSettings().followMe || unavailable)
				StopFollowing("The plan to start the story was canceled.");
			else if (combat)
				StopFollowing("The actors stopped following because of combat.");
			else if (g_escort->progress.Expired(cal->GetDaysPassed()))
				StopFollowing("The actors stopped following after a day.");
			else if (g_escort->progress.Separated(separated, std::chrono::steady_clock::now()))
				StopFollowing("The actors stopped following after falling behind.");
		}

		// the story menu: the overlay shows the stories that can play now; the player's pick comes back as op "menu"
		void ShowMenu(const StartDef& a_s, RE::ActorHandle a_actor, const std::vector<std::string>& a_stories,
			const std::vector<bool>& a_solo, std::uint64_t a_generation)
		{
			Menu m{ ++g_menuToken, a_s.pack + "|" + a_s.quest + "|" + a_s.id, a_s.info, a_actor, a_stories, a_solo, a_generation, IsTalkStart(a_s) };
			json items = json::array();
			for (const auto& id : a_stories) {
				const auto sc = Scripts::Get(Scripts::Story(id));
				std::string title = id;
				if (sc.is_object() && sc.contains("title")) {
					const auto& t = sc["title"];
					if (t.is_string()) title = t.get<std::string>();
					else if (t.is_object() && t.contains("en") && t["en"].is_string()) title = t["en"].get<std::string>();
				}
				items.push_back({ { "story", id }, { "title", title } });
			}
			g_menu = m;
			const auto actor = a_actor.get();
			View::Show("story menu");
			View::SetCursor(true, "story menu");
			View::Send(json{ { "type", "menu" }, { "data", { { "token", m.token }, { "title", "Which story do you want to play?" }, { "who", actor ? std::string(actor->GetDisplayFullName()) : std::string() }, { "scene", Scene::Active() }, { "items", items } } } }.dump());
			logger::info("quests: '{}': a menu of {} stories", a_s.id, a_stories.size());
		}

		// the player picked a start's line (the speaker), pressed its prompt or cast its spell (the actor it was on):
		// play its story with them (the first that can play, or the player's pick of those that can), or apply its end
		void OnStart(const StartDef& a_s, RE::Actor* a_speaker, std::uint64_t a_generation)
		{
			if (!g_events.Accept(a_generation)) return;
			if (a_s.stories.empty()) {
				ApplyEnd(a_s, a_speaker);
				return;
			}
			if (!a_speaker) {
				if (!a_s.interact) RefuseStart(a_s, {}, {}, a_generation);
				return;
			}
			if (RefuseFollowConflict(a_s, a_generation)) return;
			std::shared_ptr<EventLaunch> launch;
			if (!a_s.on.empty()) {
				launch = std::make_shared<EventLaunch>();
				g_eventLaunch = launch;
			}
			const auto handle = a_speaker->GetHandle();
			const auto who = std::string(a_speaker->GetDisplayFullName());
			// Check each story in order (with the actor, or alone for a solo story); "first" stops at the
			// first that can play, "menu" collects every one that can
			struct Try
			{
				StartDef                 start;
				RE::ActorHandle          actor;
				std::string              who, firstWhy;
				std::size_t              next = 0;
				std::vector<std::string> fit;
				std::vector<bool>        solo;
			};
			auto t = std::make_shared<Try>(Try{ a_s, handle, who });
			auto step = std::make_shared<std::function<void()>>();
			*step = [t, step, launch, a_generation]() {
				if (!g_events.Accept(a_generation) || (launch && g_eventLaunch.lock() != launch)) {
					SKSE::GetTaskInterface()->AddTask([step]() { *step = nullptr; });
					return;
				}
				const auto& st = t->start;
				if (t->next >= st.stories.size() || (!st.menu && !t->fit.empty())) {
					if (t->fit.empty()) {
						logger::info("quests: no story of '{}' can play now: {}", st.id, t->firstWhy.empty() ? "the actor is gone" : t->firstWhy);
						RefuseStart(st, t->who, t->firstWhy, a_generation);
					} else {
						const auto proceed = [t, launch, a_generation]() {
							const auto& start = t->start;
							if (start.menu && t->fit.size() > 1) ShowMenu(start, t->actor, t->fit, t->solo, a_generation);
							else PlayOrOfferFollow(start, t->fit[0], t->solo[0], t->actor, a_generation, launch);
						};
						if (st.deferredReply.empty()) {
							if (!RefuseFollowConflict(st, a_generation)) proceed();
						}
						else QueueReply(t->who + ": " + st.deferredReply, a_generation, [t, a_generation]() {
							if (RefuseFollowConflict(t->start, a_generation)) return false;
							const auto speaker = t->actor.get();
							if (!MeetingBusy() && TopicAllows(*Snapshot(), t->start, speaker.get())) return true;
							RefuseStart(t->start, t->who, {}, a_generation);
							return false;
						}, proceed);
					}
					SKSE::GetTaskInterface()->AddTask([step]() { *step = nullptr; });   // the chain is done: free the closure (not while it runs)
					return;
				}
				const auto story = st.stories[t->next++];
				const bool solo = Solo(story);
				const auto actor = t->actor.get();
				if (!actor) {
					t->next = st.stories.size();
					(*step)();
					return;
				}
				const auto actors = solo ? std::vector<RE::Actor*>{} : CastWith(story, actor.get());
				const bool ok = CallStatic("OStimVNQuestPreflight", "CheckStart", [t, step, story, solo](const Var& r) {
					const std::string why = r.IsString() ? std::string(r.GetString()) : std::string("?");
					if (why.empty()) {
						t->fit.push_back(story);
						t->solo.push_back(solo);
					} else if (t->firstWhy.empty()) t->firstWhy = why;
					if (*step) (*step)();
				},
					RE::BSFixedString(story), actors);
				if (!ok) {
					logger::error("quests: OStimVNQuestPreflight.CheckStart could not be called (is Scripts/OStimVNQuestPreflight.pex installed?)");
					RefuseStart(st, t->who, {}, a_generation);
					SKSE::GetTaskInterface()->AddTask([step]() { *step = nullptr; });
				}
			};
			logger::info("quests: '{}' ({} / {}): {} with {}", a_s.id, a_s.pack, a_s.quest, a_s.menu ? "a menu of its stories" : "its story", who);
			(*step)();
		}

		// a quest's powers (its spell starts): the player has them while it runs, not before and not after
		void SyncPowers(const QuestDef& a_def)
		{
			if (a_def.powers.empty()) return;
			const auto pc = RE::PlayerCharacter::GetSingleton();
			const auto q = RE::TESForm::LookupByID<RE::TESQuest>(a_def.form);
			if (!pc || !q) return;
			const bool want = Running(q) && !q->IsCompleted();
			for (const auto id : a_def.powers) {
				const auto sp = RE::TESForm::LookupByID<RE::SpellItem>(id);
				if (!sp) continue;
				if (want && !pc->HasSpell(sp)) {
					pc->AddSpell(sp);
					logger::info("quests: the player gets the power '{}' (quest '{}')", sp->GetFullName(), a_def.key);
				} else if (!want && pc->HasSpell(sp)) {
					pc->RemoveSpell(sp);
					logger::info("quests: the power '{}' is taken away (quest '{}' is over)", sp->GetFullName(), a_def.key);
				}
			}
		}

		// the effect landed on the actor: its conditions (on the spell's effect, the start's "shows when") pass?
		bool EffectConditions(const StartDef& a_s, RE::Actor* a_target, RE::TESObjectREFR* a_caster)
		{
			const auto sp = a_s.spell ? RE::TESForm::LookupByID<RE::SpellItem>(a_s.spell) : nullptr;
			if (!sp) return true;
			for (const auto e : sp->effects)
				if (e && e->baseEffect && e->baseEffect->GetFormID() == a_s.info) return e->conditions.IsTrue(a_target, a_caster);
			return true;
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

		// ---------------------------------------------------------------- event starts
		// the clock of the "hour" events: the game days passed at the last look (-1: not yet, after a load)
		double g_lastDays = -1.0;

		// the game is free for a story: no OStim scene, no story waiting, no menu, no dialogue, the player not in a fight
		bool FreeForEvent()
		{
			const auto pc = RE::PlayerCharacter::GetSingleton();
			const auto ui = RE::UI::GetSingleton();
			if (!pc || !pc->Get3D() || !pc->GetParentCell()) return false;
			if (Scene::PlayerThreadRunning() || g_pending || g_menu || g_where || !g_eventLaunch.expired()) return false;
			if (ui && (ui->GameIsPaused() || ui->IsMenuOpen(RE::DialogueMenu::MENU_NAME) || ui->IsMenuOpen(RE::LoadingMenu::MENU_NAME))) return false;
			return !pc->IsInCombat() && !pc->IsDead();
		}

		// the conditions of an event start, on its actor (or the player) against the player
		bool EventConditions(const StartDef& a_s, RE::TESObjectREFR* a_subject)
		{
			const auto mgef = RE::TESForm::LookupByID<RE::EffectSetting>(a_s.info);
			const auto pc = RE::PlayerCharacter::GetSingleton();
			return mgef && a_subject && mgef->conditions.IsTrue(a_subject, pc);
		}

		bool StageOnly(const StartDef& a_s)
		{
			const auto& e = a_s.onEnd;
			if (!a_s.parallelStages || !a_s.stories.empty() || !e.is_object()) return false;
			for (const auto& [key, _] : e.items())
				if (key != "stage" && key != "quests") return false;
			return (e.contains("stage") && e["stage"].is_number_integer()) ||
			       (e.contains("quests") && e["quests"].is_object() && !e["quests"].empty());
		}

		// Check conditions before dispatching any effects. Stage changes can run asynchronously in Papyrus.
		// a_only: starts to try, empty = all of the kind
		void FireEvent(const std::string& a_kind, const std::set<RE::FormID>& a_only, std::uint64_t a_generation,
			const std::string& a_pack = {}, const std::string& a_name = {})
		{
			if (!FreeForEvent()) {
				logger::info("quests: event '{}': the game is busy (a scene, a menu, a fight): no event start", a_kind);
				return;
			}
			const auto d = Snapshot();
			const auto pc = RE::PlayerCharacter::GetSingleton();
			std::vector<std::pair<const StartDef*, RE::ActorHandle>> stages;
			std::pair<const StartDef*, RE::ActorHandle> first{};
			for (const auto& [fid, s] : d->starts) {
				if (s.on != a_kind || (!a_only.empty() && !a_only.contains(fid))) continue;
				if (a_kind == "script" && (s.pack != a_pack || s.event != a_name)) continue;
				const bool stageOnly = StageOnly(s);
				if (!stageOnly && first.first) continue;
				RE::Actor* subject = pc;
				if (!s.npc.empty()) {
					subject = ActorOf(s.pack, s.npc);
					if (!subject || subject->IsDead()) continue;   // the actor is not near: not now
				}
				if (!EventConditions(s, subject)) continue;
				if (stageOnly) stages.emplace_back(&s, subject->GetHandle());
				else first = { &s, subject->GetHandle() };
			}
			const auto fire = [&](const StartDef& s, RE::ActorHandle a_subject) {
				const auto subject = a_subject.get();
				if (!subject) return;
				logger::info("quests: event '{}': start '{}' ({} / {}) fires", a_kind, s.id, s.pack, s.quest);
				OnStart(s, subject.get(), a_generation);
			};
			for (const auto& [start, subject] : stages) fire(*start, subject);
			if (first.first) fire(*first.first, first.second);
		}

		// an event came: look a few seconds later (after the load screen or the wake-up), on the game thread
		void QueueEvent(const std::string& a_kind, std::set<RE::FormID> a_only = {})
		{
			const auto d = Snapshot();
			if (std::ranges::none_of(d->starts, [&](const auto& p) { return p.second.on == a_kind; })) return;
			const auto generation = g_events.Capture(true);
			if (!generation) return;
			std::thread([a_kind, only = std::move(a_only), generation = *generation]() {
				std::this_thread::sleep_for(std::chrono::seconds(3));
				if (const auto t = SKSE::GetTaskInterface()) t->AddTask([a_kind, only, generation]() {
					if (g_events.Accept(generation, true)) FireEvent(a_kind, only, generation);
				});
				else g_events.Accept(generation, true);
			}).detach();
		}

		// the clock: the "hour" starts whose hour came since the last look (once per game day each)
		void CheckClock()
		{
			const auto cal = RE::Calendar::GetSingleton();
			const auto pc = RE::PlayerCharacter::GetSingleton();
			if (!cal || !pc || !pc->GetParentCell()) return;
			const double now = cal->GetDaysPassed();
			const double last = g_lastDays;
			g_lastDays = now;
			if (last < 0.0 || now <= last || now - last > 1.0) return;   // a load, or a jump of a day or more (no flood)
			const auto d = Snapshot();
			std::set<RE::FormID> due;
			for (const auto& [fid, s] : d->starts) {
				if (s.on != "hour" || s.at < 0) continue;
				double at = std::floor(last) + s.at / 24.0;
				if (at <= last) at += 1.0;
				if (at <= now) due.insert(fid);
			}
			if (!due.empty()) QueueEvent("hour", std::move(due));
		}

		class EventSink :
			public RE::BSTEventSink<RE::TESActorLocationChangeEvent>,
			public RE::BSTEventSink<RE::TESSleepStopEvent>
		{
		public:
			static EventSink* Get()
			{
				static EventSink s;
				return &s;
			}
			RE::BSEventNotifyControl ProcessEvent(const RE::TESActorLocationChangeEvent* a_e, RE::BSTEventSource<RE::TESActorLocationChangeEvent>*) override
			{
				if (a_e && a_e->actor && a_e->actor->IsPlayerRef() && a_e->newLoc != a_e->oldLoc) QueueEvent("arrive");
				return RE::BSEventNotifyControl::kContinue;
			}
			RE::BSEventNotifyControl ProcessEvent(const RE::TESSleepStopEvent*, RE::BSTEventSource<RE::TESSleepStopEvent>*) override
			{
				QueueEvent("wake");
				return RE::BSEventNotifyControl::kContinue;
			}
		};

		class Sink :
			public RE::BSTEventSink<RE::TESTopicInfoEvent>,
			public RE::BSTEventSink<RE::TESMagicEffectApplyEvent>,
			public RE::BSTEventSink<RE::TESQuestStageEvent>,
			public RE::BSTEventSink<RE::TESQuestStartStopEvent>,
			public RE::BSTEventSink<RE::TESCombatEvent>,
			public RE::BSTEventSink<RE::MenuOpenCloseEvent>
		{
		public:
			static Sink* Get()
			{
				static Sink s;
				return &s;
			}
			RE::BSEventNotifyControl ProcessEvent(const RE::TESTopicInfoEvent* a_e, RE::BSTEventSource<RE::TESTopicInfoEvent>*) override
			{
				if (!a_e) return RE::BSEventNotifyControl::kContinue;
				const auto generation = g_events.Capture();
				if (!generation) return RE::BSEventNotifyControl::kContinue;
				using TopicEvent = RE::TESTopicInfoEvent::TopicInfoEventType;
				const auto ref = a_e->speakerRef.get();
				const auto actor = ref ? ref->As<RE::Actor>() : nullptr;
				// The shared follow INFOs belong to OStimVN.esp, outside the story-pack start lookup.
				if (a_e->type.get() == TopicEvent::kTopicEnd && g_escort && actor && g_escort->meeting.speaker == actor->GetHandle()) {
					for (std::size_t i = 0; i < kFollowInfos.size(); ++i) {
						if (a_e->topicInfoFormID != RuntimeId(fmt::format("{:06X}", kFollowInfos[i]), "OStimVN.esp")) continue;
						const auto token = g_escort->meeting.token;
						SKSE::GetTaskInterface()->AddTask(g_events.Guard(*generation, [i, token]() { FollowAction(token, Follow::Topic(i)); }));
						return RE::BSEventNotifyControl::kContinue;
					}
				}
				const auto d = Snapshot();
				const auto it = d->starts.find(a_e->topicInfoFormID);
				if (it == d->starts.end() || it->second.interact || !it->second.on.empty()) return RE::BSEventNotifyControl::kContinue;
				const auto& def = it->second;
				const auto flags = def.onEnd.find("flags");
				const bool flagsAtTopicBegin = def.stories.empty() && flags != def.onEnd.end() && flags->is_object() && !flags->empty();
				if (a_e->type.get() == TopicEvent::kTopicBegin && flagsAtTopicBegin) {
					// Skyrim can evaluate linked INFOs before the task queued at topic end runs.
					// Apply only the flags here and update their ESP globals before returning to dialogue.
					auto apply = g_events.Guard(*generation, [sets = *flags]() {
						if (!Scripts::ApplySets(sets, false).empty()) RefreshGates();
					});
					const auto main = RE::Main::GetSingleton();
					if (main && main->GetMainRuntimeData().threadID == GetCurrentThreadId()) apply();
					else SKSE::GetTaskInterface()->AddTask(std::move(apply));
					return RE::BSEventNotifyControl::kContinue;
				}
				if (a_e->type.get() != TopicEvent::kTopicEnd) return RE::BSEventNotifyControl::kContinue;
				const RE::ActorHandle h = actor ? actor->GetHandle() : RE::ActorHandle();
				auto start = def;
				if (flagsAtTopicBegin) start.onEnd.erase("flags");   // relative changes must run only once
				SKSE::GetTaskInterface()->AddTask(g_events.Guard(*generation, [start, h, generation = *generation]() {
					OnStart(start, h.get().get(), generation);
				}));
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
				const auto player = caster->GetHandle();
				const auto generation = g_events.Capture();
				if (!generation) return RE::BSEventNotifyControl::kContinue;
				SKSE::GetTaskInterface()->AddTask(g_events.Guard(*generation, [start, h, player, generation = *generation]() {
					const auto a = h.get();
					const auto pc = player.get();
					if (!a) return;
					// a spell cast at someone the start isn't for (its conditions are on the effect)
					if (!EffectConditions(start, a.get(), pc.get())) {
						logger::info("quests: '{}' cast at {}: its conditions don't pass", start.id, a->GetDisplayFullName());
						const auto text = std::string(a->GetDisplayFullName()) + " doesn't react.";
						if (start.dialogueRefusals) QueueRefusalMessage(text, generation);
						else Notify(text);
						return;
					}
					OnStart(start, a.get(), generation);
				}));
				return RE::BSEventNotifyControl::kContinue;
			}
			RE::BSEventNotifyControl ProcessEvent(const RE::TESQuestStageEvent* a_e, RE::BSTEventSource<RE::TESQuestStageEvent>*) override
			{
				if (a_e) Queue(a_e->formID);
				return RE::BSEventNotifyControl::kContinue;
			}
			RE::BSEventNotifyControl ProcessEvent(const RE::TESQuestStartStopEvent* a_e, RE::BSTEventSource<RE::TESQuestStartStopEvent>*) override
			{
				if (a_e) Queue(a_e->formID);   // started: objectives and powers; stopped: the powers go
				return RE::BSEventNotifyControl::kContinue;
			}

			RE::BSEventNotifyControl ProcessEvent(const RE::TESCombatEvent* a_e, RE::BSTEventSource<RE::TESCombatEvent>*) override
			{
				if (!a_e || !a_e->actor || a_e->newState.get() != RE::ACTOR_COMBAT_STATE::kCombat) return RE::BSEventNotifyControl::kContinue;
				const auto actor = a_e->actor->As<RE::Actor>();
				const auto target = a_e->targetActor ? a_e->targetActor->As<RE::Actor>() : nullptr;
				if (const auto gen = g_events.Capture(); gen && g_escort && actor) {
					const auto token = g_escort->meeting.token;
					const auto h = actor->GetHandle();
					const auto other = target ? target->GetHandle() : RE::ActorHandle();
					SKSE::GetTaskInterface()->AddTask(g_events.Guard(*gen, [token, h, other]() {
						if (!g_escort || g_escort->meeting.token != token) return;
						const auto& meeting = g_escort->meeting;
						if (h == meeting.speaker || other == meeting.speaker ||
							std::ranges::find(meeting.actors, h) != meeting.actors.end() ||
							std::ranges::find(meeting.actors, other) != meeting.actors.end())
							StopFollowing("The actors stopped following because of combat.");
					}));
				}
				return RE::BSEventNotifyControl::kContinue;
			}
			RE::BSEventNotifyControl ProcessEvent(const RE::MenuOpenCloseEvent* a_e, RE::BSTEventSource<RE::MenuOpenCloseEvent>*) override
			{
				if (!a_e) return RE::BSEventNotifyControl::kContinue;
				if (a_e->menuName == RE::DialogueMenu::MENU_NAME && !a_e->opening)
					if (const auto gen = g_events.Capture())
						SKSE::GetTaskInterface()->AddTask(g_events.Guard(*gen, []() { ShowWhere(); TryPlace(); }));
				if (a_e->menuName == RE::MessageBoxMenu::MENU_NAME && !a_e->opening && g_followReply)
					SKSE::GetTaskInterface()->AddTask(g_events.Guard(g_followReply->generation, []() { ApplyFollowReply(); }));
				if (a_e->menuName == RE::SleepWaitMenu::MENU_NAME && g_escort) {
					const auto cal = RE::Calendar::GetSingleton();
					if (cal && a_e->opening) g_escort->restStarted = cal->GetDaysPassed();
					else if (cal && g_escort->restStarted) {
						const bool rested = Follow::LongRest(*g_escort->restStarted, cal->GetDaysPassed());
						g_escort->restStarted.reset();
						if (rested) StopFollowing("The actors stopped following while you rested.");
					}
				}
				return RE::BSEventNotifyControl::kContinue;
			}

		private:
			static void Queue(RE::FormID a_quest)
			{
				const auto d = Snapshot();
				if (!d->quests.contains(a_quest) && !d->watch.contains(a_quest)) return;
				SKSE::GetTaskInterface()->AddTask([a_quest]() {
					const auto d2 = Snapshot();
					if (const auto it = d2->quests.find(a_quest); it != d2->quests.end()) Sync(it->second);
					// another mod's quest moved on: the quests that start after it
					if (const auto w = d2->watch.find(a_quest); w != d2->watch.end())
						for (const auto f : w->second)
							if (const auto it = d2->quests.find(f); it != d2->quests.end()) CheckAfter(it->second);
				});
			}
		};
	}

	namespace
	{
		// npcs[k].affection (ranks, lower, quiet) and npcs[k].fids.affection (the faction the export wrote)
		void LoadAffection(std::map<std::string, AffectionDef>& a_out, const std::string& a_pack, const std::string& a_plugin, const std::string& a_key, const json& a_npc)
		{
			if (!a_npc.is_object() || !a_npc.contains("fids") || !a_npc["fids"].is_object()) return;
			const auto fid = Resolve(StrOf(a_npc["fids"], "affection"), a_plugin);
			if (!fid) return;
			AffectionDef def;
			def.faction = fid;
			def.name = StrOf(a_npc, "name").empty() ? a_key : StrOf(a_npc, "name");
			const auto cfg = a_npc.value("affection", json::object());
			if (cfg.is_object()) {
				def.lower = cfg.value("lower", false);
				def.quiet = cfg.value("quiet", false);
				static const std::pair<const char*, std::int32_t> kRanks[] = { { "friend", 1 }, { "confidant", 2 }, { "ally", 3 }, { "lover", 4 } };
				if (cfg.contains("ranks") && cfg["ranks"].is_object())
					for (const auto& [name, rank] : kRanks)
						if (cfg["ranks"].contains(name) && cfg["ranks"][name].is_number_integer()) def.ranks.emplace_back(cfg["ranks"][name].get<std::int32_t>(), rank);
				std::ranges::sort(def.ranks);
			}
			a_out[a_pack + "|" + a_key] = std::move(def);
		}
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
			d->eventNames.AddPack(pack);
			if (m.contains("npcs") && m["npcs"].is_object())
				for (const auto& [k, n] : m["npcs"].items()) {
					if (const auto id = StrOf(n, "id"); !id.empty()) d->npcs.Add(pack + ":" + k, { id, StrOf(n, "ref") });
					LoadAffection(d->affection, pack, plugin, k, n);
				}
			std::size_t nq = 0, ns = 0;
			for (const auto& [qk, q] : m["quests"].items()) {
				if (!q.is_object()) continue;
				QuestDef qd;
				qd.pack = pack;
				qd.key = qk;
				qd.title = StrOf(q, "title");
				qd.startsWithGame = q.value("startsWithGame", true);
				if (q.contains("startsAfter") && q["startsAfter"].is_object()) {
					for (const auto& [id, c] : q["startsAfter"].items()) {
						const auto other = ResolveId(id);
						if (!other) logger::warn("quests: pack {}: quest '{}' starts after {}, which is not in the game (is that mod enabled?): it never starts", pack, qk, id);
						else qd.after.emplace_back(other, c);
					}
					// it starts when the other quests get there, not with the game; one missing: never
					qd.startsWithGame = false;
					if (qd.after.size() != q["startsAfter"].size()) qd.after.clear();
				}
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
					if (st.contains("stories") && st["stories"].is_array()) {
						for (const auto& x : st["stories"])
							if (x.is_string() && !x.get<std::string>().empty()) sd.stories.push_back(x.get<std::string>());
					} else if (const auto one = StrOf(st, "story"); !one.empty()) sd.stories.push_back(one);
					sd.menu = StrOf(st, "pick") == "menu";
					sd.follow = !st.contains("follow") || st["follow"] != false;
					sd.refuse = StrOf(st, "refuse");
					sd.dialogueRefusals = m.contains("dialogueRefusals") && m["dialogueRefusals"] == true;
					sd.npc = StrOf(st, "npc");
					// an Interact start has "interact" (the prompt's word); its trigger is its effect, not a dialogue INFO
					const bool spell = st.contains("spell") && !st.contains("interact");
					sd.interact = st.contains("interact") || spell;
					// an event start: its trigger is an event, its conditions sit on its effect
					if (!sd.interact && st.contains("on")) {
						sd.on = StrOf(st, "on");
						sd.parallelStages = st.contains("parallelStages") && st["parallelStages"] == true;
						sd.event = StrOf(st, "event");
						sd.at = st.contains("at") && st["at"].is_number_integer() ? st["at"].get<int>() : -1;
					}
					if (!sd.interact && sd.on.empty() && !sd.stories.empty() &&
						m.contains("deferredReplies") && m["deferredReplies"] == true)
						sd.deferredReply = StrOf(st, "reply");
					sd.info = Resolve(StrOf(st["fids"], sd.interact || !sd.on.empty() ? "effect" : "info"), plugin);
					// a Talk to start's INFO is loaded only while its quest runs: take its id from the plugin
					if (!sd.info && !sd.interact && sd.on.empty()) sd.info = RuntimeId(StrOf(st["fids"], "info"), plugin);
					if (sd.interact) sd.spell = Resolve(StrOf(st["fids"], "spell"), plugin);
					if (spell && sd.spell) qd.powers.push_back(sd.spell);
					if (!sd.info) {
						logger::warn("quests: pack {}: start '{}' of quest '{}' is not in {} (export the plugin again)", pack, sd.id, qk, plugin);
						continue;
					}
					const auto when = st.value("when", json::object());
					if (when.is_object() && when.contains("flags") && when["flags"].is_object() && !when["flags"].empty()) {
						sd.flags = when["flags"];
						sd.gate = Resolve(StrOf(st["fids"], "gate"), plugin);
					}
					if (st.contains("cooldown")) {
						const auto& c = st["cooldown"];
						const bool once = c.is_string() && c.get<std::string>() == "once";
						if (once || (c.is_number() && c.get<float>() > 0.0f)) {
							sd.cooldownHours = once ? -1.0f : c.get<float>();
							sd.cooldown = Resolve(StrOf(st["fids"], "cooldown"), plugin);
							if (!sd.cooldown) logger::warn("quests: pack {}: start '{}' has a cooldown but its global is not in {} (export the plugin again)", pack, sd.id, plugin);
						}
					}
					sd.onEnd = st.value("onEnd", json::object());
					if (st.contains("endings") && st["endings"].is_object()) {
						sd.endings = st["endings"];
						for (const auto& [id, _] : sd.endings.items())
							if (const auto first = sd.endingIds.Add(id); !first.empty())
								logger::warn("quests: pack {}: start '{}': ending ids '{}' and '{}' differ only by case; non-exact spelling resolves to '{}'", pack, sd.id, first, id, first);
					}
					for (auto& sid : sd.stories) {
						sid = Scripts::CanonicalId(sid);
						if (!Scripts::Get(sid).is_object()) logger::warn("quests: pack {}: start '{}' plays story '{}', which no pack has", pack, sd.id, sid);
					}
					prompts = prompts || (sd.interact && !spell);
					d->starts[sd.info] = std::move(sd);
					++ns;
				}
				if (prompts) {
					qd.perk = Resolve(q.contains("fids") ? StrOf(q["fids"], "perk") : std::string(), plugin);
					if (!qd.perk) logger::warn("quests: pack {}: quest '{}' has prompts but its perk is not in {} (export the plugin again)", pack, qk, plugin);
				}
				for (const auto& [other, _] : qd.after) d->watch[other].push_back(qd.form);
				d->keys[pack + "|" + qk] = qd.form;
				d->quests[qd.form] = std::move(qd);
				++nq;
			}
			logger::info("quests: pack {}: {} quests, {} starts (plugin {})", pack, nq, ns, plugin);
		}
		for (const auto& [_, start] : d->starts)
			if (start.on == "script" && !start.event.empty()) d->eventNames.Add(start.pack, start.event);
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
		src->AddEventSink<RE::TESCombatEvent>(Sink::Get());
		if (const auto ui = RE::UI::GetSingleton()) {
			ui->AddEventSink<RE::MenuOpenCloseEvent>(Sink::Get());
			REL::Relocation<std::uintptr_t> npcVtable{ RE::TESNPC::VTABLE[0] };
			NpcActivate::original = npcVtable.write_vfunc(0x37, NpcActivate::Thunk);  // TESNPC::Activate
		}
		// event starts: arriving somewhere, waking up, and a clock for the hours (every 5 seconds, on the game thread)
		src->AddEventSink<RE::TESActorLocationChangeEvent>(EventSink::Get());
		src->AddEventSink<RE::TESSleepStopEvent>(EventSink::Get());
		std::thread([]() {
			for (;;) {
				std::this_thread::sleep_for(std::chrono::seconds(5));
				if (const auto t = SKSE::GetTaskInterface()) t->AddTask([]() {
					if (!g_events.Capture()) return;
					CheckFollowing();
					ShowWhere();
					TryPlace();
					CheckClock();
				});
			}
		}).detach();
	}

	bool QueueTestRefusal(std::string a_text)
	{
		const auto generation = g_events.Capture();
		if (!generation) return false;
		QueueRefusalMessage(std::move(a_text), *generation);
		return true;
	}

	void OnPreLoad()
	{
		g_events.SetLoading(true);
		g_startMessages.clear();
		g_startMessagePollQueued = false;
		g_where.reset();
		g_whereShowing = false;
		g_escort.reset();  // the destination save's aliases are cleared in OnGameLoaded
		g_followReply.reset();
		g_eventLaunch.reset();
		if (g_pending) {
			const auto script = g_pending->launch.FailureScript(g_pending->playing);
			Scripts::CaptureDroppedRun(script, g_pending->launch.run);
		}
		g_pending.reset();
		g_menu.reset();
	}

	void OnGameLoaded()
	{
		const auto follow = FollowForm<RE::TESQuest>(kFollowQuest);
		if (Running(follow)) StopFollowing("The plan to start the story was canceled on load.");
		g_pending.reset();
		g_menu.reset();
		g_lastDays = -1.0;   // the clock starts again from the loaded game's time
		GrantPerks();
		RefreshGates();

		const auto d = Snapshot();
		for (const auto& [_, q] : d->quests) {
			Sync(q);
			CheckAfter(q);
		}
		g_events.SetLoading(false);
	}

	bool FireQuestEvent(const std::string& a_pack, const std::string& a_event)
	{
		const auto tasks = SKSE::GetTaskInterface();
		if (!tasks || a_pack.empty() || a_event.empty()) return false;
		const auto generation = g_events.Capture();
		const auto names = Snapshot()->eventNames.Resolve(a_pack, a_event);
		if (!generation || !names) return false;
		tasks->AddTask([pack = names->first, event = names->second, generation = *generation]() {
			if (!g_events.Accept(generation)) return;
			RefreshGates();   // the caller may just have changed a flag
			FireEvent("script", {}, generation, pack, event);
		});
		return true;
	}

	void FlagsChanged()
	{
		if (g_gatesQueued.exchange(true)) return;
		if (const auto t = SKSE::GetTaskInterface()) t->AddTask([]() { RefreshGates(); });
		else g_gatesQueued = false;
	}

	std::string ResolveNearbyId(const std::string& a_id)
	{
		return Snapshot()->npcs.ResolveNearbyId(a_id);
	}

	bool BindRun(const std::string& a_run, std::uint64_t a_epoch, const std::string& a_script)
	{
		if (!g_pending || !g_pending->launch.WaitingFor(a_run) ||
			Scripts::Story(a_script) != Scripts::Story(g_pending->launch.story)) return false;
		g_pending->launch.sceneEpoch = a_epoch;
		g_pending->playing = a_script;
		Transform::StoryStarted(g_pending->actor.get().get());
		return true;
	}

	bool SelectRunScript(const std::string& a_run, const std::string& a_script)
	{
		return g_pending && g_pending->launch.Select(a_run, a_script);
	}

	bool CanStartRun(const std::string& a_run, const std::string& a_script)
	{
		return g_pending && g_pending->launch.CanStart(a_run, a_script);
	}

	void FailRun(const std::string& a_run, const std::string& a_known)
	{
		if (!g_pending || !g_pending->launch.WaitingFor(a_run)) return;
		const auto script = g_pending->launch.FailureScript(a_known);
		auto failed = std::move(*g_pending);
		g_pending.reset();
		Scripts::SendRunEnd(script, failed.launch.run, -1.0f);
		if (!failed.refusal.empty() && g_events.Accept(failed.generation))
			QueueRefusalMessage(std::move(failed.refusal), failed.generation);
	}

	void AbortBoundRun(std::uint64_t a_epoch)
	{
		if (!g_pending || !a_epoch || g_pending->launch.sceneEpoch != a_epoch) return;
		const auto run = g_pending->launch.run;
		const auto script = g_pending->playing;
		Scripts::SendRunEnd(script, run, 0.0f);
		EndRun(a_epoch, run, script, {}, false);
	}

	void EndRun(std::uint64_t a_epoch, const std::string& a_run, const std::string& a_script, const std::string& a_beat, bool a_completed)
	{
		if (!g_pending || !a_epoch || g_pending->launch.sceneEpoch != a_epoch ||
			g_pending->launch.run != a_run || g_pending->playing != a_script) return;
		const auto p = *g_pending;
		g_pending.reset();
		Transform::StoryEnded(p.actor.get().get());
		if (!a_completed) {
			logger::info("quests: story {} ended early: its start's end effects wait for another try", a_script);
			return;
		}
		const auto d = Snapshot();
		const auto it = d->starts.find(p.info);
		if (it == d->starts.end()) return;
		const auto& start = it->second;
		auto flags = ApplyEnd(start, p.actor.get().get(), a_beat);
		if (flags.empty()) return;
		// The callback gets its own copy of these values. A later run cannot replace them.
		auto result = RunResult::Identity(a_run, a_script);
		result.update(json{ { "pack", start.pack }, { "quest", start.quest }, { "start", start.id },
			{ "beat", a_beat }, { "flags", std::move(flags) } });
		Scripts::SendEvent("OSV_ScriptResult", result.dump(), 1.0f);
	}

	void OnMenu(std::uint64_t a_token, const std::string& a_story)
	{
		if (!g_menu || g_menu->token != a_token || !g_events.Accept(g_menu->generation)) return;
		const auto m = *g_menu;
		g_menu.reset();
		if (!Scene::Active()) View::Hide("story menu closed");
		const auto it = std::ranges::find(m.stories, Scripts::CanonicalId(a_story));
		if (a_story.empty() || it == m.stories.end()) {
			logger::info("quests: the story menu was closed: nothing plays");
			return;
		}
		const auto d = Snapshot();
		const auto st = d->starts.find(m.info);
		if (st == d->starts.end()) {
			if (m.talk) QueueRefusalMessage("The story is unavailable here.", m.generation);
			return;
		}
		std::shared_ptr<EventLaunch> launch;
		if (!st->second.on.empty()) {
			launch = std::make_shared<EventLaunch>();
			g_eventLaunch = launch;
		}
		PlayOrOfferFollow(st->second, *it, m.solo[static_cast<std::size_t>(it - m.stories.begin())], m.actor, m.generation, launch);
	}

	void CancelMenu(const char* a_why)
	{
		if (!g_menu) return;
		// Magelight's Escape (or the cursor key) ended UI mode while the menu was up: without the cursor the player
		// can't pick, so the menu closes as with Esc or Cancel (the page hides it; it doesn't answer)
		logger::info("quests: the story menu loses the cursor ({})", a_why);
		View::Send(R"({"type":"menuClose","data":{}})");
		OnMenu(g_menu->token, "");
	}
}
