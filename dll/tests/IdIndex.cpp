#include "IdIndex.h"
#include "QuestActors.h"
#include "QuestEventQueue.h"

#include <iostream>

int main()
{
	OSV::IdIndex ids;
	if (!ids.Add("quest-storm").empty() ||
		ids.Resolve("quest-STORM") != "quest-storm" ||
		ids.Resolve("UNKNOWN") != "UNKNOWN" ||
		!ids.Add("quest-storm").empty() ||
		ids.Add("quest-STORM") != "quest-storm" ||
		!ids.Add("QUEST-storm").empty() ||
		ids.Resolve("quest-STORM") != "quest-STORM" ||
		ids.Resolve("QuEsT-StOrM") != "quest-storm") {
		std::cerr << "ID resolution did not preserve exact spelling or the first registered match\n";
		return 1;
	}
	OSV::QuestActors actors;
	actors.Add("Guild-College:nirya", { "Skyrim.esm|01C19B", "Skyrim.esm|01C1A5" });
	actors.Add("guild-college:NIRYA", { "Another.esp|001001", "" });
	const std::vector<std::string> inputs{ "Skyrim.esm|01c194", "GUILD-COLLEGE:NIRYA", "guild-college:NIRYA", "Guild-College:unknown", "player" };
	std::vector<std::string> resolved;
	for (const auto& id : inputs)
		if (auto value = actors.ResolveNearbyId(id); !value.empty()) resolved.push_back(std::move(value));
	if (resolved != std::vector<std::string>{ "Skyrim.esm|01c194", "Skyrim.esm|01C19B", "Another.esp|001001", "player" } ||
	    actors.Find("GUILD-COLLEGE:NIRYA") || actors.Find("Guild-College:nirya")->ref != "Skyrim.esm|01C1A5") {
		std::cerr << "Papyrus actor IDs did not resolve correctly or the internal lookup lost its placed reference\n";
		return 1;
	}
	OSV::QuestEventQueue queue;
	queue.SetLoading(false);
	const auto oldDelayed = queue.Capture(true);
	const auto oldWork = queue.Capture();
	queue.SetLoading(true);
	if (!oldDelayed || !oldWork || queue.Capture() || queue.Capture(true)) return 1;
	queue.SetLoading(false);
	const auto next = queue.Capture(true);
	if (!next || queue.Accept(*oldDelayed, true) || queue.Accept(*oldWork) || queue.Capture(true) ||
	    !queue.Accept(*next, true) || !queue.Capture(true)) {
		std::cerr << "a stale request dispatched or cleared the new save's queue reservation\n";
		return 1;
	}

	// The guarded callback used by SetTheirStageSoon keeps the original event's save
	// even when an actor retry schedules the final write.
	int writes = 0;
	int retries = 0;
	const auto original = *queue.Capture();
	auto delayedWrite = queue.Guard(original, [&] { ++writes; });
	auto retryStage = queue.Guard(original, [&] { ++retries; });
	retryStage();
	queue.SetLoading(true);
	queue.SetLoading(false);
	retryStage();
	delayedWrite();
	queue.Guard(*queue.Capture(), [&] { ++writes; })();
	if (retries != 1 || writes != 1) {
		std::cerr << "a delayed quest stage write or retry crossed a save load\n";
		return 1;
	}
}
