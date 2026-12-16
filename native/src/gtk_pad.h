// GTK's WebKit build may omit the Gamepad API. SDL handles device discovery
// and platform mappings. The reader still owns gestures and button actions.
#include <SDL3/SDL.h>
#include <string.h>

typedef struct { int family, buttons, axes[4]; } PadSample;
static SDL_Gamepad *pad;

static bool pad_start(void) {
    if (!SDL_InitSubSystem(SDL_INIT_GAMEPAD)) return false;
    SDL_SetGamepadEventsEnabled(false);
    SDL_SetJoystickEventsEnabled(false);
    return true;
}

static void pad_close(void) {
    if (pad) SDL_CloseGamepad(pad);
    pad = NULL;
}

static int pad_family(SDL_GamepadType type) {
    switch (type) {
        case SDL_GAMEPAD_TYPE_PS3:
        case SDL_GAMEPAD_TYPE_PS4:
        case SDL_GAMEPAD_TYPE_PS5: return 2;
        case SDL_GAMEPAD_TYPE_NINTENDO_SWITCH_PRO:
        case SDL_GAMEPAD_TYPE_NINTENDO_SWITCH_JOYCON_PAIR: return 3;
        default: return 1;
    }
}

static PadSample pad_read(void) {
    SDL_UpdateGamepads();
    if (pad && !SDL_GamepadConnected(pad)) {
        pad_close();
        return (PadSample){0};
    }
    if (!pad) {
        int n = 0;
        SDL_JoystickID *ids = SDL_GetGamepads(&n);
        for (int i = 0; i < n && !pad; i++) pad = SDL_OpenGamepad(ids[i]);
        SDL_free(ids);
        if (!pad) return (PadSample){0};
    }
    // SDL south/east/west/north are physical positions, including on Switch.
    static const SDL_GamepadButton mapping[] = {
        SDL_GAMEPAD_BUTTON_SOUTH, SDL_GAMEPAD_BUTTON_EAST,
        SDL_GAMEPAD_BUTTON_WEST, SDL_GAMEPAD_BUTTON_NORTH,
        SDL_GAMEPAD_BUTTON_LEFT_SHOULDER, SDL_GAMEPAD_BUTTON_RIGHT_SHOULDER,
        SDL_GAMEPAD_BUTTON_INVALID, SDL_GAMEPAD_BUTTON_INVALID,
        SDL_GAMEPAD_BUTTON_BACK, SDL_GAMEPAD_BUTTON_START,
        SDL_GAMEPAD_BUTTON_LEFT_STICK, SDL_GAMEPAD_BUTTON_RIGHT_STICK,
        SDL_GAMEPAD_BUTTON_DPAD_UP, SDL_GAMEPAD_BUTTON_DPAD_DOWN,
        SDL_GAMEPAD_BUTTON_DPAD_LEFT, SDL_GAMEPAD_BUTTON_DPAD_RIGHT
    };
    PadSample s = { .family = pad_family(SDL_GetGamepadType(pad)) };
    for (int i = 0; i < 16; i++)
        if (mapping[i] != SDL_GAMEPAD_BUTTON_INVALID && SDL_GetGamepadButton(pad, mapping[i]))
            s.buttons |= 1 << i;
    if (SDL_GetGamepadAxis(pad, SDL_GAMEPAD_AXIS_LEFT_TRIGGER) > 16384) s.buttons |= 1 << 6;
    if (SDL_GetGamepadAxis(pad, SDL_GAMEPAD_AXIS_RIGHT_TRIGGER) > 16384) s.buttons |= 1 << 7;
    for (int i = 0; i < 4; i++) {
        int v = SDL_GetGamepadAxis(pad, (SDL_GamepadAxis)i);
        s.axes[i] = (v > -4096 && v < 4096) ? 0 : v / 128;
    }
    return s;
}

#ifdef AI4U_PAD_TEST
// Standalone CI executable, never part of the distributed reader.
#include <assert.h>
#include <stdio.h>
int main(void) {
    assert(pad_start());
    assert(pad_family(SDL_GAMEPAD_TYPE_PS5) == 2);
    assert(pad_family(SDL_GAMEPAD_TYPE_NINTENDO_SWITCH_PRO) == 3);
    for (int i = 0; i < 2; i++) {
        SDL_VirtualJoystickDesc spec;
        SDL_INIT_INTERFACE(&spec);
        spec.type = SDL_JOYSTICK_TYPE_GAMEPAD;
        spec.name = "AI4U Test Controller";
        spec.naxes = SDL_GAMEPAD_AXIS_COUNT;
        spec.nbuttons = SDL_GAMEPAD_BUTTON_COUNT;
        SDL_JoystickID id = SDL_AttachVirtualJoystick(&spec);
        assert(id && pad_read().family != 0);
        SDL_Joystick *js = SDL_GetGamepadJoystick(pad);
        assert(SDL_GetJoystickID(js) == id);
        assert(SDL_SetJoystickVirtualButton(js, SDL_GAMEPAD_BUTTON_SOUTH, true));
        assert(SDL_SetJoystickVirtualButton(js, SDL_GAMEPAD_BUTTON_START, true));
        assert(SDL_SetJoystickVirtualButton(js, SDL_GAMEPAD_BUTTON_DPAD_RIGHT, true));
        for (int j = 0; j < 4; j++) assert(SDL_SetJoystickVirtualAxis(js, j, (j+1)*6144));
        assert(SDL_SetJoystickVirtualAxis(js, SDL_GAMEPAD_AXIS_RIGHT_TRIGGER, 32767));
        PadSample sample = pad_read();
        assert(sample.buttons == (1 | (1<<7) | (1<<9) | (1<<15)));
        for (int j = 0; j < 4; j++) assert(sample.axes[j] == (j+1)*48);
        assert(SDL_SetJoystickVirtualButton(js, SDL_GAMEPAD_BUTTON_SOUTH, false));
        assert(!(pad_read().buttons & 1));
        assert(SDL_DetachVirtualJoystick(id));
        assert(!pad_read().family && !pad);
    }
    SDL_QuitSubSystem(SDL_INIT_GAMEPAD);
    puts("SDL virtual gamepad passed: sticks, buttons, trigger, detach, reconnect");
}
#endif
