// OStim's ModAPI, Threads interface and Papyrus API have no per-thread end-on-climax override.
// Its climax listeners run before ThreadActor::climaxInner writes the timer. Guard those writes
// at their source so we don't clear an existing duration timer or change the user's MCM.
#include "PCH.h"
#include "Climax.h"

#include <Windows.h>
#include <xbyak/xbyak.h>

namespace OSV::Climax
{
	namespace
	{
		// OStim Standalone 7.5.2a (OStim.dll 7.5.2.1). These are the two timer stores reachable
		// on a player thread: player-only, then male/female or all actors. The NPC-only store is separate.
		constexpr std::uint32_t kTimestamp = 0x6AF6CB29;
		constexpr std::uint32_t kImageSize = 0x884000;
		constexpr std::array kSites{ 0xCA36Du, 0xCA3BEu };
		constexpr std::array<std::uint8_t, 17> kOriginal{
			0x48, 0x8B, 0x86, 0xB0, 0x00, 0x00, 0x00,                    // mov rax, [rsi+0xB0] (ThreadActor::thread)
			0xC7, 0x80, 0x24, 0x01, 0x00, 0x00, 0xA0, 0x0F, 0x00, 0x00  // mov dword [rax+0x124], 4000
		};
		// Both continuations overwrite flags before reading them (cmp, or an ABI call).
		constexpr std::array<std::array<std::uint8_t, 13>, 2> kResume{{
			{ 0x80, 0xBE, 0xD5, 0x00, 0x00, 0x00, 0x00, 0x74, 0x1B, 0x80, 0xBE, 0xD6, 0x00 },
			{ 0x48, 0x8B, 0x8E, 0xB0, 0x00, 0x00, 0x00, 0x48, 0x8B, 0x01, 0xFF, 0x50, 0x08 },
		}};
		// This nearby thread-ID load also checks the layout used by the guard.
		constexpr std::array<std::uint8_t, 6> kThreadIDLoad{ 0x48, 0x8B, 0xD0, 0x8B, 0x49, 0x10 };
		constexpr std::uint32_t kThreadIDLoadRva = 0xCA272;
		constexpr int kPlayerThreadId = 0;

		// Low bit: a story is playing. Remaining bits: generation, so a delayed page call
		// cannot guard a replacement thread. The x64 stub reads the flag from this aligned atomic.
		alignas(8) std::atomic<std::uint64_t> g_state{ 0 };
		static_assert(decltype(g_state)::is_always_lock_free && sizeof(g_state) == 8);

		bool Matches(const std::uint8_t* a_image)
		{
			const auto dos = reinterpret_cast<const IMAGE_DOS_HEADER*>(a_image);
			const auto pe = reinterpret_cast<const IMAGE_NT_HEADERS64*>(a_image + dos->e_lfanew);
			if (pe->FileHeader.TimeDateStamp != kTimestamp || pe->OptionalHeader.SizeOfImage != kImageSize) return false;
			if (std::memcmp(a_image + kThreadIDLoadRva, kThreadIDLoad.data(), kThreadIDLoad.size())) return false;
			for (std::size_t i = 0; i < kSites.size(); ++i) {
				const auto site = a_image + kSites[i];
				if (std::memcmp(site, kOriginal.data(), kOriginal.size()) ||
					std::memcmp(site + kOriginal.size(), kResume[i].data(), kResume[i].size())) return false;
			}
			return true;
		}
	}

	std::uint64_t ThreadBoundary()
	{
		auto old = g_state.load();
		while (!g_state.compare_exchange_weak(old, (old | 1u) + 1u)) {}
		return (old | 1u) + 1u;
	}

	void StoryPlaying(std::uint64_t a_thread, bool a_playing)
	{
		auto expected = a_thread | (a_playing ? 0u : 1u);
		g_state.compare_exchange_strong(expected, a_thread | (a_playing ? 1u : 0u));
	}

	void Install(void* a_ostim)
	{
		const auto image = static_cast<std::uint8_t*>(a_ostim);
		if (!Matches(image)) {
			logger::warn("climax guard: unsupported OStim.dll build or modified timer code");
			return;
		}

		constexpr std::size_t kCodeSize = 256;
		const auto code = VirtualAlloc(nullptr, kCodeSize, MEM_RESERVE | MEM_COMMIT, PAGE_READWRITE);
		if (!code) {
			logger::warn("climax guard: could not allocate code");
			return;
		}
		std::array<const std::uint8_t*, kSites.size()> entries{};
		Xbyak::CodeGenerator stub(kCodeSize, code);
		for (std::size_t i = 0; i < kSites.size(); ++i) {
			entries[i] = stub.getCurr();
			Xbyak::Label write, resume, target;
			stub.mov(stub.rax, reinterpret_cast<std::uintptr_t>(&g_state));
			stub.test(stub.byte[stub.rax], 1);
			stub.mov(stub.rax, stub.ptr[stub.rsi + 0xB0]);   // the original thread load
			stub.jz(write);
			stub.cmp(stub.dword[stub.rax + 0x10], kPlayerThreadId);
			stub.je(resume);
			stub.L(write);
			stub.mov(stub.dword[stub.rax + 0x124], 4000);
			stub.L(resume);
			stub.jmp(stub.ptr[stub.rip + target]);
			stub.L(target);
			stub.dq(reinterpret_cast<std::uintptr_t>(image + kSites[i] + kOriginal.size()));
		}
		stub.ready();

		const auto first = image + kSites.front();
		const auto span = kSites.back() - kSites.front() + kOriginal.size();
		DWORD protection;
		if (!VirtualProtect(code, kCodeSize, PAGE_EXECUTE_READ, &protection) ||
			!FlushInstructionCache(GetCurrentProcess(), code, stub.getSize()) ||
			!VirtualProtect(first, span, PAGE_EXECUTE_READWRITE, &protection)) {
			VirtualFree(code, 0, MEM_RELEASE);
			logger::warn("climax guard: could not set code protection");
			return;
		}
		for (std::size_t i = 0; i < kSites.size(); ++i) {
			// jmp qword [rip] with an inline absolute target; OStim and the stub can be any distance apart.
			std::array<std::uint8_t, kOriginal.size()> jump{ 0xFF, 0x25, 0, 0, 0, 0 };
			std::memcpy(jump.data() + 6, &entries[i], sizeof(entries[i]));
			std::memcpy(image + kSites[i], jump.data(), jump.size());
		}
		FlushInstructionCache(GetCurrentProcess(), first, span);
		DWORD ignored;
		VirtualProtect(first, span, protection, &ignored);
		logger::info("climax guard: enabled for OStim 7.5.2a");
	}
}
