#include "IdIndex.h"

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
}
