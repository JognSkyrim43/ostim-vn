#include "QuestFollow.h"

using namespace OSV::Follow;
using namespace std::chrono_literals;

static_assert(OffersChoice(true, true, true));
static_assert(!OffersChoice(true, false, true));
static_assert(!OffersChoice(false, true, true));
static_assert(!OffersChoice(true, true, false));
static_assert(Choice(0) == Action::start && Choice(1) == Action::follow && Choice(-1) == Action::cancel);
static_assert(Topic(0) == Action::start && Topic(1) == Action::further && Topic(2) == Action::cancel);
static_assert(!LongRest(10.0, 10.04) && LongRest(10.0, 10.0 + 2.0 / 24.0));

int main()
{
	Progress follow{ 10.0 };
	const Progress::Time now{};
	if (follow.Expired(10.999) || !follow.Expired(11.0)) return 1;
	if (follow.Separated(true, now) || follow.Separated(true, now + 19s) || !follow.Separated(true, now + 20s)) return 2;
	if (follow.Separated(false, now + 21s) || follow.Separated(true, now + 22s) ||
		!follow.Separated(true, now + 42s)) return 3;
}
