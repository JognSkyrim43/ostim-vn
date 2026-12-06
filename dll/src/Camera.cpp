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

	// ---------------------------------------------------------------- watch stories (the thread holds only NPCs)
	//
	// OStim starts its scene camera (Thread::Thread: GameCamera::startSceneMode, FOV, free camera speed) and Cinematic OStim
	// Camera films only for the player's thread. A watch story's thread is an NPC thread, so OStim VN does for it what
	// those do for a player thread:
	//  1. Cinematic OStim Camera (CinematicOStimCamera.dll) has a "Watch" path for scenes the player isn't in: its Watch
	//     key calls the DLL's Papyrus native CinematicOStimCamera.WatchToggle, which films the scene most in front of
	//     the player within its iWatchRange (COC_KeyAlias registers every OStim NPC thread it hears about). We press that
	//     "key" for the story's thread and check CinematicOStimCamera.WatchedScene("OStim") until it is this thread.
	//  2. Without that mod (or when the player picks it): OStim's own scene mode as GameCamera.cpp writes it: Improved
	//     Camera's forced third person, or its free camera (OStim's MCM "free camera"), and OStim's FOV, all put back
	//     by WatchEnd. OStim's MCM values are read from OStim.esp's globals (OStim NG MCM/MCMTable.h).
	// The camera is put back on every ending (leave, interrupt, the thread ending, join, a load); on a join the
	// cinematic camera starts again on the player's scene, and OStim's own mode is ended first (the new player thread
	// starts it again; two toggles of the free camera would turn it off).
	namespace
	{
		enum class WMode { None, Cinematic, OStim };
		WMode         g_wmode = WMode::None;
		std::uint32_t g_wthread = 0;
		std::uint64_t g_wseq = 0;       // bumps on every begin and end: a late answer for an old watch is dropped
		bool          g_wtoggled = false;   // WatchToggle was sent for this watch
		bool          g_wrejoin = false;    // the cinematic camera filmed the watch that just joined the player
		std::uint64_t g_playerSceneSeq = 0;
		struct WatchCameraChanges
		{
			std::optional<float> fovBefore;
			bool enabledPovScript = false;
			bool disabledPovSwitch = false;
			bool enteredFreeCamera = false;
			bool pushedFreeContext = false;
			bool wasFirstPerson = false;
			bool forcedThirdPerson = false;
		};
		WatchCameraChanges g_watchChanges;
		constexpr auto kPovSwitch = RE::UserEvents::USER_EVENT_FLAG::kPOVSwitch;
		constexpr auto kFreeCameraContext = RE::ControlMap::InputContextID::kTFCMode;

		constexpr RE::FormID kOStimFreeCam = 0xDDE, kOStimFreeCamFov = 0xDE0, kOStimImproved = 0xDE6, kOStimFirstPersonAfter = 0xE12;   // OStim.esp globals

		float OStimGlobal(RE::FormID a_id)
		{
			const auto dh = RE::TESDataHandler::GetSingleton();
			const auto g = dh ? dh->LookupForm<RE::TESGlobal>(a_id, "OStim.esp") : nullptr;
			return g ? g->value : 0.0f;
		}

		bool CocLoaded() { return GetModuleHandleW(L"CinematicOStimCamera.dll") != nullptr; }

		class IntCallback : public RE::BSScript::IStackCallbackFunctor
		{
		public:
			explicit IntCallback(std::function<void(bool, int)> a_then) :
				_then(std::move(a_then)) {}
			void operator()(RE::BSScript::Variable a_result) override
			{
				const bool ok = a_result.IsInt() || a_result.IsBool();
				const int  v = a_result.IsInt() ? a_result.GetSInt() : a_result.IsBool() ? (a_result.GetBool() ? 1 : 0) : 0;
				SKSE::GetTaskInterface()->AddTask([then = _then, ok, v]() { then(ok, v); });
			}
			void SetObject(const RE::BSTSmartPointer<RE::BSScript::Object>&) override {}

		private:
			std::function<void(bool, int)> _then;
		};

		void After(int a_ms, std::function<void()> a_fn)
		{
			std::thread([a_ms, fn = std::move(a_fn)]() {
				std::this_thread::sleep_for(std::chrono::milliseconds(a_ms));
				SKSE::GetTaskInterface()->AddTask(fn);
			}).detach();
		}

		// CinematicOStimCamera's natives. Each only records a request; the camera acts on its next frame.
		void CocWatchedScene(std::function<void(bool, int)> a_then)
		{
			const auto vm = RE::BSScript::Internal::VirtualMachine::GetSingleton();
			RE::BSTSmartPointer<RE::BSScript::IStackCallbackFunctor> cb{ new IntCallback(std::move(a_then)) };
			const auto args = RE::MakeFunctionArguments(RE::BSFixedString("OStim"));
			if (!vm || !vm->DispatchStaticCall("CinematicOStimCamera", "WatchedScene", args, cb)) {
				logger::warn("camera: CinematicOStimCamera.WatchedScene could not be called (its scripts?)");
				cb->operator()(RE::BSScript::Variable{});   // answers "not ok" on the game thread
			}
		}
		void CocVoid(const char* a_fn)
		{
			const auto vm = RE::BSScript::Internal::VirtualMachine::GetSingleton();
			RE::BSTSmartPointer<RE::BSScript::IStackCallbackFunctor> none;
			const auto args = RE::MakeFunctionArguments();
			if (!vm || !vm->DispatchStaticCall("CinematicOStimCamera", a_fn, args, none)) logger::warn("camera: CinematicOStimCamera.{} could not be called", a_fn);
		}

		// OStim's scene camera and FOV, with ownership tracked for each change.
		void OStimBegin(std::uint64_t a_seq)
		{
			const auto cam = RE::PlayerCamera::GetSingleton();
			const auto controls = RE::PlayerControls::GetSingleton();
			if (!cam || !controls) return;
			const bool improved = OStimGlobal(kOStimImproved) != 0.0f;
			const bool freeCam = OStimGlobal(kOStimFreeCam) != 0.0f;
			const auto fov = static_cast<float>(static_cast<int>(OStimGlobal(kOStimFreeCamFov)));
			g_wmode = WMode::OStim;
			g_watchChanges.wasFirstPerson = cam->IsInFirstPerson();
			if (improved && !controls->data.povScriptMode) {
				controls->data.povScriptMode = true;
				g_watchChanges.enabledPovScript = true;
			}
			if (!cam->IsInFreeCameraMode() && (freeCam || improved)) {
				if (!freeCam) {
					cam->ForceFirstPerson();
					if (const auto map = RE::ControlMap::GetSingleton(); map && map->IsPOVSwitchControlsEnabled()) {
						map->GetRuntimeData().enabledControls.reset(kPovSwitch);
						g_watchChanges.disabledPovSwitch = true;
					}
				}
				cam->ForceThirdPerson();
				g_watchChanges.forcedThirdPerson = cam->IsInThirdPerson();
				if (freeCam) {
					After(250, [a_seq]() {
						if (g_wseq != a_seq || g_wmode != WMode::OStim) return;
						const auto camera = RE::PlayerCamera::GetSingleton();
						if (!camera || camera->IsInFreeCameraMode()) return;
						camera->ToggleFreeCameraMode(false);
						g_watchChanges.enteredFreeCamera = camera->IsInFreeCameraMode();
						if (const auto map = RE::ControlMap::GetSingleton(); map && g_watchChanges.enteredFreeCamera) {
							map->PushInputContext(kFreeCameraContext);
							g_watchChanges.pushedFreeContext = true;
						}
					});
				}
			}
			if (fov > 0.0f && cam->GetRuntimeData2().worldFOV != fov) {
				g_watchChanges.fovBefore = cam->GetRuntimeData2().worldFOV;
				cam->GetRuntimeData2().worldFOV = fov;
			}
			logger::info("camera: watch: OStim's scene camera ({}{}, FOV {})", freeCam ? "free camera" : improved ? "Improved Camera third person" : "the player's own view",
				improved ? ", Improved Camera on" : "", cam->GetRuntimeData2().worldFOV);
		}

		void OStimEnd(bool a_join)
		{
			const auto changes = std::exchange(g_watchChanges, {});
			const auto map = RE::ControlMap::GetSingleton();
			if (const auto cam = RE::PlayerCamera::GetSingleton()) {
				if (changes.enteredFreeCamera && cam->IsInFreeCameraMode()) {
					cam->ToggleFreeCameraMode(false);
					if (map && changes.pushedFreeContext && !cam->IsInFreeCameraMode()) map->PopInputContext(kFreeCameraContext);
				}
				if (changes.fovBefore) cam->GetRuntimeData2().worldFOV = *changes.fovBefore;
				if (changes.forcedThirdPerson && cam->IsInThirdPerson() &&
					(changes.wasFirstPerson || (!a_join && OStimGlobal(kOStimFirstPersonAfter) != 0.0f))) cam->ForceFirstPerson();
			}
			if (map && changes.disabledPovSwitch) map->GetRuntimeData().enabledControls.set(kPovSwitch);
			if (const auto controls = RE::PlayerControls::GetSingleton(); controls && changes.enabledPovScript) controls->data.povScriptMode = false;
		}

		// press the Watch "key" until the cinematic camera films this thread (it needs the thread registered, and the scene near)
		void CocTry(std::uint64_t a_seq, std::uint32_t a_thread, int a_attempt)
		{
			if (g_wseq != a_seq) return;
			CocWatchedScene([a_seq, a_thread, a_attempt](bool a_ok, int a_id) {
				if (g_wseq != a_seq) return;
				if (a_ok && a_id == static_cast<int>(a_thread)) {
					g_wmode = WMode::Cinematic;
					logger::info("camera: watch: Cinematic OStim Camera films thread {} (attempt {})", a_thread, a_attempt + 1);
					return;
				}
				if (a_attempt >= 6) {
					logger::warn("camera: watch: Cinematic OStim Camera did not start on thread {} ({} tries; WatchedScene {}): {}", a_thread, a_attempt, a_ok ? a_id : -2,
						GetSettings().watchCamera == 0 ? "OStim's scene camera instead" : "the player's own view");
					if (GetSettings().watchCamera == 0) OStimBegin(a_seq);
					return;
				}
				g_wtoggled = true;
				CocVoid("WatchToggle");   // films the scene most in front within its range; stops another one it was filming
				After(800, [a_seq, a_thread, a_attempt]() { CocTry(a_seq, a_thread, a_attempt + 1); });
			});
		}

		void CocStopIfFilming(std::uint64_t a_seq, std::uint32_t a_thread, int a_tries)
		{
			if (g_wseq != a_seq) return;
			CocWatchedScene([a_seq, a_thread, a_tries](bool a_ok, int a_id) {
				if (g_wseq != a_seq) return;
				if (a_ok && a_id == static_cast<int>(a_thread)) {
					CocVoid("WatchToggle");
					logger::info("camera: watch: Cinematic OStim Camera stopped on thread {}", a_thread);
				} else if (a_tries > 0) {
					After(800, [a_seq, a_thread, a_tries]() { CocStopIfFilming(a_seq, a_thread, a_tries - 1); });   // a request made just before may start a frame later
				}
			});
		}
	}

	void WatchBegin(std::uint32_t a_thread)
	{
		WatchEnd("a new watch");
		const auto seq = ++g_wseq;
		g_wthread = a_thread;
		g_wtoggled = false;
		g_wrejoin = false;
		const int  setting = GetSettings().watchCamera;
		const bool coc = CocLoaded();
		if (setting == 3) {
			logger::info("camera: watch: WatchCamera = off; the player's own view");
		} else if (setting == 2 || (setting == 0 && !coc)) {
			OStimBegin(seq);
		} else if (!coc) {
			logger::warn("camera: watch: WatchCamera = cinematic, but Cinematic OStim Camera is not installed; the player's own view");
		} else {
			After(1500, [seq, a_thread]() { CocTry(seq, a_thread, 0); });   // its script registers the thread on OStim's start event
		}
	}

	void WatchEnd(const char* a_why, bool a_join)
	{
		const auto thread = std::exchange(g_wthread, 0u);
		if (!thread) {
			// Join may be refused after its camera teardown queued a stop. Clear the handoff without cancelling that stop.
			if (!a_join) g_wrejoin = false;
			return;
		}
		++g_wseq;
		const auto mode = std::exchange(g_wmode, WMode::None);
		const bool toggled = std::exchange(g_wtoggled, false);
		g_wrejoin = a_join && mode == WMode::Cinematic;
		if (mode == WMode::OStim) OStimEnd(a_join);
		if (toggled) CocStopIfFilming(g_wseq, thread, 2);
		logger::info("camera: watch ended ({}): {}", a_why, mode == WMode::Cinematic ? "cinematic camera" : mode == WMode::OStim ? "OStim's scene camera put back" : "no camera of ours was on");
	}

	void AfterJoin(RE::Actor* a_partner)
	{
		if (!std::exchange(g_wrejoin, false)) return;
		if (!a_partner) return;
		const auto handle = a_partner->GetHandle();
		const auto watchSeq = g_wseq;
		const auto sceneSeq = g_playerSceneSeq;
		After(1500, [handle, watchSeq, sceneSeq]() {   // COC's auto start may film the player's scene already
			if (watchSeq != g_wseq || sceneSeq != g_playerSceneSeq) return;
			const auto vm = RE::BSScript::Internal::VirtualMachine::GetSingleton();
			RE::BSTSmartPointer<RE::BSScript::IStackCallbackFunctor> cb{ new IntCallback([handle, watchSeq, sceneSeq](bool a_ok, int a_active) {
				if (watchSeq != g_wseq || sceneSeq != g_playerSceneSeq) return;
				if (a_ok && a_active) {
					logger::info("camera: join: Cinematic OStim Camera already films the player's scene");
					return;
				}
				const auto partner = handle.get();
				if (!partner) return;
				const auto vm2 = RE::BSScript::Internal::VirtualMachine::GetSingleton();
				RE::BSTSmartPointer<RE::BSScript::IStackCallbackFunctor> none;
				RE::Actor* actor = partner.get();
				const auto args = RE::MakeFunctionArguments(std::move(actor));
				if (!vm2 || !vm2->DispatchStaticCall("CinematicOStimCamera", "Start", args, none)) logger::warn("camera: join: CinematicOStimCamera.Start could not be called");
				else logger::info("camera: join: Cinematic OStim Camera started on the player's scene (as it filmed the watch)");
			}) };
			const auto args = RE::MakeFunctionArguments();
			if (!vm || !vm->DispatchStaticCall("CinematicOStimCamera", "IsActive", args, cb)) logger::warn("camera: join: CinematicOStimCamera.IsActive could not be called");
		});
	}

	std::string WatchState()
	{
		return g_wmode == WMode::Cinematic ? "cinematic" : g_wmode == WMode::OStim ? "ostim" : "none";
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
		++g_playerSceneSeq;
		g_running = false;
		++g_holdSeq;
		g_holding = false;
		g_last = g_kept = {};
	}
}
