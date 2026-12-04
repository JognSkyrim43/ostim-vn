// The player's camera across OStim's furniture moves.
//
// OStim's ChangeFurniture (a chain's `then`, or the player picking furniture in OStim's menus) ends and restarts its
// scene camera mode around the move (OStim NG Core/Thread/ThreadFurniture.cpp: GameCamera::endSceneMode, then
// startSceneMode). With its Improved Camera support that forces first person and back to third person, so the
// third-person zoom comes back at its closest: the view sits at the player's head (black or blurred), and a camera mod
// that set the zoom once when it started filming (Cinematic OStim Camera) never takes the camera back. OStim then sends
// `ostim_furniturechanged` (thread id as its number).
//
// So while the player's scene runs, the zoom is read on every poll tick; a reading kept two ticks in a row is the
// camera as it is. When the player's thread changes furniture, for a few seconds the camera is put back to that: third
// person if it was, and its zoom. Nothing is done when the zoom didn't change (OStim's own camera without a camera
// mod, OStim's free camera), so it is harmless with any camera mod or none. No other mod's settings are touched.

#include "OSV.h"

namespace OSV::Camera
{
	namespace
	{
		struct View
		{
			bool  valid = false;
			float target = 0.0f;    // ThirdPersonState::targetZoomOffset
			float current = 0.0f;   // ThirdPersonState::currentZoomOffset
		};

		constexpr float kTolerance = 0.01f;
		constexpr auto  kHold = std::chrono::milliseconds(3000);   // after the move: how long the view is held
		constexpr auto  kStep = std::chrono::milliseconds(50);

		View                       g_last;        // the last reading (game thread)
		View                       g_kept;        // a reading seen twice in a row: the camera as it is (game thread)
		std::atomic<std::uint32_t> g_thread{ 0 };
		std::atomic<bool>          g_running{ false };
		std::atomic<std::uint64_t> g_holdSeq{ 0 };
		std::atomic<bool>          g_holding{ false };   // set by the event sink at once (any thread): no reading is kept meanwhile

		RE::ThirdPersonState* ThirdPerson(RE::PlayerCamera* a_cam)
		{
			if (!a_cam || !a_cam->currentState || a_cam->currentState->id != RE::CameraState::kThirdPerson) return nullptr;
			return static_cast<RE::ThirdPersonState*>(a_cam->currentState.get());
		}

		View Read()
		{
			View v;
			if (const auto tp = ThirdPerson(RE::PlayerCamera::GetSingleton())) v = { true, tp->targetZoomOffset, tp->currentZoomOffset };
			return v;
		}

		bool Same(const View& a, const View& b) { return a.valid == b.valid && std::abs(a.target - b.target) <= kTolerance; }

		const char* StateName(RE::PlayerCamera* a_cam)
		{
			if (!a_cam || !a_cam->currentState) return "none";
			switch (a_cam->currentState->id) {
			case RE::CameraState::kFirstPerson: return "first person";
			case RE::CameraState::kFree: return "free camera";
			case RE::CameraState::kThirdPerson: return "third person";
			case RE::CameraState::kFurniture: return "furniture";
			case RE::CameraState::kAnimated: return "animated";
			case RE::CameraState::kTween: return "tween";
			case RE::CameraState::kPCTransition: return "transition";
			default: return "other";
			}
		}

		// one step of the hold (game thread); the steps run for kHold after the move
		void HoldStep(std::uint64_t a_seq, std::chrono::steady_clock::time_point a_until, int a_fixes)
		{
			if (g_holdSeq.load() != a_seq) return;
			const auto cam = RE::PlayerCamera::GetSingleton();
			const auto kept = g_kept;
			if (!g_running.load() || !kept.valid || !cam || std::chrono::steady_clock::now() >= a_until) {
				if (a_fixes) logger::info("camera: held after the furniture change ({} fix(es)); now {}, zoom {:.2f}", a_fixes, StateName(cam), Read().target);
				g_holding = false;
				g_last = Read();
				return;
			}
			if (cam->IsInFirstPerson() && !cam->IsInFreeCameraMode()) {
				logger::info("camera: the furniture change left first person; back to third person");
				cam->ForceThirdPerson();
				++a_fixes;
			} else if (const auto tp = ThirdPerson(cam); tp && std::abs(tp->targetZoomOffset - kept.target) > kTolerance) {
				logger::info("camera: the furniture change set the zoom to {:.2f} (was {:.2f}); put back", tp->targetZoomOffset, kept.target);
				tp->targetZoomOffset = kept.target;
				tp->currentZoomOffset = kept.current;
				++a_fixes;
			}
			std::thread([a_seq, a_until, a_fixes]() {
				std::this_thread::sleep_for(kStep);
				SKSE::GetTaskInterface()->AddTask([a_seq, a_until, a_fixes]() { HoldStep(a_seq, a_until, a_fixes); });
			}).detach();
		}

		class Sink : public RE::BSTEventSink<SKSE::ModCallbackEvent>
		{
		public:
			RE::BSEventNotifyControl ProcessEvent(const SKSE::ModCallbackEvent* a_event, RE::BSTEventSource<SKSE::ModCallbackEvent>*) override
			{
				// OStim sends it from its fade thread, right after restarting its scene camera: hold at once, act on the game thread
				if (!a_event || a_event->eventName != "ostim_furniturechanged") return RE::BSEventNotifyControl::kContinue;
				const auto thread = static_cast<std::uint32_t>(a_event->numArg);
				if (!g_running.load() || thread != g_thread.load()) return RE::BSEventNotifyControl::kContinue;
				g_holding = true;
				const auto seq = ++g_holdSeq;
				SKSE::GetTaskInterface()->AddTask([seq, thread]() {
					const auto cam = RE::PlayerCamera::GetSingleton();
					const auto kept = g_kept;
					const auto now = Read();
					logger::info("camera: thread {} changed furniture; before: {}, now: {} ({}{})", thread,
						kept.valid ? fmt::format("third person, zoom {:.2f}", kept.target) : std::string("not third person"), StateName(cam),
						now.valid ? fmt::format("zoom {:.2f}", now.target) : std::string("no zoom"), cam && cam->IsInFreeCameraMode() ? ", free camera" : "");
					HoldStep(seq, std::chrono::steady_clock::now() + kHold, 0);
				});
				return RE::BSEventNotifyControl::kContinue;
			}
		};
	}

	void Init()
	{
		static Sink sink;
		if (const auto src = SKSE::GetModCallbackEventSource()) {
			src->AddEventSink(&sink);
			logger::info("camera: watching OStim's furniture changes");
		}
	}

	void Tick(std::uint32_t a_thread)
	{
		if (!g_running.exchange(true) || g_thread.load() != a_thread) {
			g_thread = a_thread;
			g_last = g_kept = {};
		}
		if (g_holding.load()) return;
		const auto now = Read();
		if (Same(now, g_last)) g_kept = now;
		g_last = now;
	}

	void SceneEnd()
	{
		g_running = false;
		++g_holdSeq;
		g_holding = false;
		g_last = g_kept = {};
	}
}
