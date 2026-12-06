#pragma once

#include <array>
#include <chrono>
#include <cstddef>
#include <optional>

namespace OSV::Follow
{
	inline constexpr float kLostDistance = 4096.0f;
	inline constexpr auto kLostGrace = std::chrono::seconds(20);

	enum class Action { start, follow, further, cancel, talk };

	constexpr bool OffersChoice(bool a_enabled, bool a_allowed, bool a_talk)
	{
		return a_enabled && a_allowed && a_talk;
	}

	constexpr Action Choice(int a_button)
	{
		switch (a_button) {
		case 0: return Action::start;
		case 1: return Action::follow;
		default: return Action::cancel;
		}
	}

	constexpr Action Topic(std::size_t a_index)
	{
		switch (a_index) {
		case 0: return Action::start;
		case 1: return Action::further;
		default: return Action::cancel;
		}
	}

	inline constexpr std::array kMenuActions{ Action::start, Action::further, Action::cancel, Action::talk };

	constexpr Action MenuChoice(std::size_t a_button)
	{
		return a_button < kMenuActions.size() ? kMenuActions[a_button] : Action::further;
	}

	constexpr bool LongRest(double a_before, double a_after)
	{
		// The game stores days as a float. Allow for rounding at the two-hour boundary.
		return (a_after - a_before) * 24.0 >= 1.999;
	}

	struct Progress
	{
		using Time = std::chrono::steady_clock::time_point;
		double started;
		std::optional<Time> separatedSince;

		bool Expired(double a_now) const { return a_now - started >= 1.0; }

		bool Separated(bool a_far, Time a_now)
		{
			if (!a_far) {
				separatedSince.reset();
				return false;
			}
			if (!separatedSince) separatedSince = a_now;
			return a_now - *separatedSince >= kLostGrace;
		}
	};
}
