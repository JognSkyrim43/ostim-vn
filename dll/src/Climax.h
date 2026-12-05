#pragma once

#include <cstdint>

namespace OSV::Climax
{
	void Install(void* a_ostim);
	std::uint64_t ThreadBoundary();   // OStim's player thread started or ended, or a save is loading
	bool CurrentThread(std::uint64_t a_thread);
	bool StoryPlaying(std::uint64_t a_thread, bool a_playing);
}
