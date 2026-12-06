// The only persistent state is Skyrim's own quest and aliases. Stopping the quest removes its AI orders
// even when an affected NPC unloaded or the loaded save has no SKSE co-save. We never edit the NPC.
#include "OSV.h"
#include "BystanderPolicy.h"
#include "IdIndex.h"

namespace OSV::Bystanders
{
	namespace
	{
		constexpr RE::FormID kQuest = 0x80C;  // OSV_PrivacyQuest in OStimVN.esp (tools/build-follow-plugin.js)
		Session g_session;
		std::string g_story;
		std::vector<RE::ActorHandle> g_cast;
		std::set<std::string> g_namedCast;

		RE::TESQuest* Quest()
		{
			const auto data = RE::TESDataHandler::GetSingleton();
			return data ? data->LookupForm<RE::TESQuest>(kQuest, "OStimVN.esp") : nullptr;
		}

		bool True(const json& a_story, const char* a_key)
		{
			const auto value = a_story.find(a_key);
			return value != a_story.end() && value->is_boolean() && value->get<bool>();
		}

		bool Public(const json& a_story)
		{
			if (True(a_story, "public") || True(a_story, "watch")) return true;
			const auto cast = a_story.find("cast");
			return cast != a_story.end() && cast->is_object() &&
				std::ranges::any_of(cast->items(), [](const auto& role) { return AudienceRole(FoldId(role.key())); });
		}

		bool OtherQuestAlias(RE::Actor* a_actor, const RE::TESQuest* a_ours)
		{
			const auto aliases = a_actor->extraList.GetByType<RE::ExtraAliasInstanceArray>();
			if (!aliases) return false;
			const RE::BSReadLockGuard lock(aliases->lock);
			return std::ranges::any_of(aliases->aliases, [&](const auto* entry) {
				return entry && entry->quest && entry->quest != a_ours;
			});
		}

		bool Threat(RE::Actor* a_actor, RE::Actor* a_player)
		{
			return !a_actor->IsDead() && !a_actor->IsDisabled() &&
				(a_actor->IsInCombat() || a_actor->IsHostileToActor(a_player));
		}

		Protection Protect(RE::Actor* a_actor, RE::PlayerCharacter* a_player, const RE::TESQuest* a_ours)
		{
			const auto race = a_actor->GetRace();
			const auto npc = RE::TESForm::LookupByID<RE::BGSKeyword>(0x13794);  // ActorTypeNPC
			const auto package = a_actor->GetCurrentPackage();
			const auto proc = package ? package->procedureType.get() : RE::PACKAGE_PROCEDURE_TYPE::kNone;
			return {
				.cast = a_actor == a_player || std::ranges::find(g_cast, a_actor->GetHandle()) != g_cast.end() ||
					(!g_namedCast.empty() && g_namedCast.contains(FoldId(Characters::IdOf(a_actor)))) || Scene::InAnyThread(a_actor),
				.follower = Scripts::IsFollower(a_actor) || a_actor->IsSummoned() || (package && package->packData.packType.get() == RE::PACKAGE_TYPE::kFollow) ||
					proc == RE::PACKAGE_PROCEDURE_TYPE::kFollowWithEscort || proc == RE::PACKAGE_PROCEDURE_TYPE::kFollowWithoutEscort,
				.sceneOrAlias = a_actor->GetCurrentScene() || a_actor->IsTalking() || proc == RE::PACKAGE_PROCEDURE_TYPE::kGreet ||
					a_actor->GetActorRuntimeData().boolBits.any(RE::Actor::BOOL_BITS::kForceGreetingPlayer) || OtherQuestAlias(a_actor, a_ours),
				.essentialOrProtected = a_actor->IsEssential() || a_actor->IsProtected(),
				.child = a_actor->IsChild(),
				.guard = a_actor->IsGuard(),
				.horseOrCreature = a_actor->IsHorse() || !npc || !race || !race->HasKeyword(npc),
				.combatOrHostile = Threat(a_actor, a_player),
			};
		}

		std::array<RE::ObjectRefHandle, kSlots> Occupants(const RE::TESQuest* a_quest)
		{
			std::array<RE::ObjectRefHandle, kSlots> occupants;
			for (std::uint32_t i = 0; i < occupants.size(); ++i) occupants[i] = a_quest->GetAliasedRef(i);
			return occupants;
		}
		void StopOrders()
		{
			g_session.End();
			const auto quest = Quest();
			if (!quest || !quest->IsRunning() || quest->IsStopping()) return;
			const auto occupants = Occupants(quest);
			quest->Stop();
			for (const auto& handle : occupants) {
				const auto ref = handle.get();
				const auto actor = ref ? ref->As<RE::Actor>() : nullptr;
				if (actor && actor->Is3DLoaded()) actor->EvaluatePackage();
			}
		}

		void Begin(const std::string& a_story)
		{
			const auto story = Scripts::Get(a_story);
			g_story = a_story;
			g_session.Start(GetSettings().privateBystanders, !story.is_object() || Public(story));
			if (!g_session.Active()) return;
			for (const auto actor : Scene::Actors()) g_cast.push_back(actor->GetHandle());
			if (const auto cast = story.find("cast"); cast != story.end() && cast->is_object()) {
				for (const auto& role : *cast) {
					if (!role.is_object()) continue;
					if (const auto id = role.find("id"); id != role.end() && id->is_string())
						g_namedCast.insert(FoldId(id->get_ref<const std::string&>()));
				}
			}
		}
	}

	void Tick(const std::string& a_playingStory)
	{
		// PlayingScript covers a normal run and a replay. A release after combat keeps g_story
		// until that run ends, so the next poll cannot start the same orders again.
		if (a_playingStory != g_story) {
			Release();
			if (!a_playingStory.empty()) Begin(a_playingStory);
		}
		if (!g_session.Active()) return;
		const auto quest = Quest();
		const auto player = RE::PlayerCharacter::GetSingleton();
		const auto processes = RE::ProcessLists::GetSingleton();
		const auto cell = player ? player->GetParentCell() : nullptr;
		if (!GetSettings().privateBystanders || !quest || !processes || !cell || player->IsDead()) {
			StopOrders();
			return;
		}
		if (quest->IsStopping()) return;

		const auto world = player->GetWorldspace();
		const auto radius = static_cast<float>(GetSettings().bystanderRadius);
		std::vector<std::pair<float, RE::ActorHandle>> nearby;
		bool threat = player->IsInCombat();
		processes->ForEachHighActor([&](RE::Actor* actor) {
			using Result = RE::BSContainer::ForEachResult;
			if (!actor || actor == player || actor->IsDead() || actor->IsDisabled() ||
				actor->GetWorldspace() != world || (!world && actor->GetParentCell() != cell)) return Result::kContinue;
			const auto distance = actor->GetPosition().GetDistance(player->GetPosition());
			if (distance > radius) return Result::kContinue;
			threat = threat || Threat(actor, player);
			if (threat) return Result::kStop;
			nearby.emplace_back(distance, actor->GetHandle());
			return Result::kContinue;
		});

		auto occupants = quest->IsRunning() ? Occupants(quest) : decltype(Occupants(quest)){};
		const bool protectedOccupant = std::ranges::any_of(occupants, [&](const auto& handle) {
			const auto ref = handle.get();
			const auto actor = ref ? ref->As<RE::Actor>() : nullptr;
			return actor && !Protect(actor, player, quest).Eligible();
		});
		if (!g_session.Continue(true, threat, protectedOccupant)) {
			logger::info("privacy: released bystanders ({})", threat ? "nearby threat" : "actor became protected");
			StopOrders();
			return;
		}

		std::ranges::sort(nearby, {}, &decltype(nearby)::value_type::first);
		for (const auto& [_, handle] : nearby) {
			const auto slot = std::ranges::find(occupants, RE::ObjectRefHandle{});
			if (slot == occupants.end()) break;
			const RE::ObjectRefHandle refHandle(handle);
			if (std::ranges::find(occupants, refHandle) != occupants.end()) continue;
			const auto actor = handle.get();
			if (!actor || !actor->Is3DLoaded() || !Protect(actor.get(), player, quest).Eligible()) continue;
			if (!quest->IsRunning() && !quest->Start()) {
				StopOrders();
				break;
			}
			const auto index = static_cast<std::uint32_t>(slot - occupants.begin());
			quest->ForceRefIntoAlias(index, actor.get());
			*slot = quest->GetAliasedRef(index);
			if (*slot == refHandle) actor->EvaluatePackage(true);
		}
	}

	void Release()
	{
		StopOrders();
		g_story.clear();
		g_cast.clear();
		g_namedCast.clear();
	}
}
