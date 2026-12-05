#pragma once

#include <cstdint>
#include <mutex>
#include <optional>
#include <utility>

namespace OSV
{
	// Delayed engine events reserve one slot. Other work only captures the current save.
	class QuestEventQueue
	{
	public:
		std::optional<std::uint64_t> Capture(bool a_delayed = false)
		{
			std::scoped_lock l(_lock);
			if (_loading || (a_delayed && _queued)) return std::nullopt;
			if (a_delayed) _queued = true;
			return _generation;
		}

		bool Accept(std::uint64_t a_generation, bool a_delayed = false)
		{
			std::scoped_lock l(_lock);
			if (_loading || _generation != a_generation || (a_delayed && !_queued)) return false;
			if (a_delayed) _queued = false;
			return true;
		}

		// Run on the game thread after any delay. This does not consume the engine event reservation.
		template <class Task>
		auto Guard(std::uint64_t a_generation, Task a_task)
		{
			return [this, a_generation, task = std::move(a_task)]() mutable {
				if (Accept(a_generation)) task();
			};
		}

		void SetLoading(bool a_loading)
		{
			std::scoped_lock l(_lock);
			if (a_loading) {
				++_generation;
				_queued = false;
			}
			_loading = a_loading;
		}

	private:
		std::mutex _lock;
		std::uint64_t _generation = 0;
		bool _loading = true;
		bool _queued = false;
	};
}
