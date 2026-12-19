// GTK's WebKit build may omit the Gamepad API. SDL handles device discovery
// and platform mappings. The reader still owns gestures and button actions.
#include <stdbool.h>
#include <SDL2/SDL.h>
#include <string.h>

typedef struct { int family, buttons, axes[4]; } PadSample;
static SDL_GameController *pad;

static bool pad_start(void) {
    // SDL2 normally maps Switch buttons by their labels. The shared reader
    // uses physical positions so A/B and X/Y can be named by the UI.
    SDL_SetHint(SDL_HINT_GAMECONTROLLER_USE_BUTTON_LABELS, "0");
    if (SDL_InitSubSystem(SDL_INIT_GAMECONTROLLER) != 0) return false;
    SDL_GameControllerEventState(SDL_IGNORE);
    SDL_JoystickEventState(SDL_IGNORE);
    return true;
}

static void pad_close(void) {
    if (pad) SDL_GameControllerClose(pad);
    pad = NULL;
}

static int pad_family(SDL_GameControllerType type) {
    switch (type) {
        case SDL_CONTROLLER_TYPE_PS3:
        case SDL_CONTROLLER_TYPE_PS4:
        case SDL_CONTROLLER_TYPE_PS5: return 2;
        case SDL_CONTROLLER_TYPE_NINTENDO_SWITCH_PRO:
        case SDL_CONTROLLER_TYPE_NINTENDO_SWITCH_JOYCON_PAIR: return 3;
        default: return 1;
    }
}

static PadSample pad_read(void) {
    SDL_GameControllerUpdate();
    if (pad && !SDL_GameControllerGetAttached(pad)) {
        pad_close();
        return (PadSample){0};
    }
    if (!pad) {
        const int n = SDL_NumJoysticks();
        for (int i = 0; i < n && !pad; i++)
            if (SDL_IsGameController(i)) pad = SDL_GameControllerOpen(i);
        if (!pad) return (PadSample){0};
    }
    // Standard gamepad order, matching the browser input path.
    static const SDL_GameControllerButton mapping[] = {
        SDL_CONTROLLER_BUTTON_A, SDL_CONTROLLER_BUTTON_B,
        SDL_CONTROLLER_BUTTON_X, SDL_CONTROLLER_BUTTON_Y,
        SDL_CONTROLLER_BUTTON_LEFTSHOULDER, SDL_CONTROLLER_BUTTON_RIGHTSHOULDER,
        SDL_CONTROLLER_BUTTON_INVALID, SDL_CONTROLLER_BUTTON_INVALID,
        SDL_CONTROLLER_BUTTON_BACK, SDL_CONTROLLER_BUTTON_START,
        SDL_CONTROLLER_BUTTON_LEFTSTICK, SDL_CONTROLLER_BUTTON_RIGHTSTICK,
        SDL_CONTROLLER_BUTTON_DPAD_UP, SDL_CONTROLLER_BUTTON_DPAD_DOWN,
        SDL_CONTROLLER_BUTTON_DPAD_LEFT, SDL_CONTROLLER_BUTTON_DPAD_RIGHT
    };
    PadSample s = { .family = pad_family(SDL_GameControllerGetType(pad)) };
    for (int i = 0; i < 16; i++)
        if (mapping[i] != SDL_CONTROLLER_BUTTON_INVALID && SDL_GameControllerGetButton(pad, mapping[i]))
            s.buttons |= 1 << i;
    if (SDL_GameControllerGetAxis(pad, SDL_CONTROLLER_AXIS_TRIGGERLEFT) > 16384) s.buttons |= 1 << 6;
    if (SDL_GameControllerGetAxis(pad, SDL_CONTROLLER_AXIS_TRIGGERRIGHT) > 16384) s.buttons |= 1 << 7;
    for (int i = 0; i < 4; i++) {
        int v = SDL_GameControllerGetAxis(pad, (SDL_GameControllerAxis)i);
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
    assert(pad_family(SDL_CONTROLLER_TYPE_PS5) == 2);
    assert(pad_family(SDL_CONTROLLER_TYPE_NINTENDO_SWITCH_PRO) == 3);
    for (int i = 0; i < 2; i++) {
        const int index = SDL_JoystickAttachVirtual(SDL_JOYSTICK_TYPE_GAMECONTROLLER,
            SDL_CONTROLLER_AXIS_MAX, SDL_CONTROLLER_BUTTON_MAX, 0);
        assert(index >= 0 && pad_read().family != 0);
        SDL_Joystick *js = SDL_GameControllerGetJoystick(pad);
        assert(SDL_JoystickInstanceID(js) == SDL_JoystickGetDeviceInstanceID(index));
        assert(SDL_JoystickSetVirtualButton(js, SDL_CONTROLLER_BUTTON_A, SDL_PRESSED) == 0);
        assert(SDL_JoystickSetVirtualButton(js, SDL_CONTROLLER_BUTTON_START, SDL_PRESSED) == 0);
        assert(SDL_JoystickSetVirtualButton(js, SDL_CONTROLLER_BUTTON_DPAD_RIGHT, SDL_PRESSED) == 0);
        for (int j = 0; j < 4; j++) assert(SDL_JoystickSetVirtualAxis(js, j, (j+1)*6144) == 0);
        assert(SDL_JoystickSetVirtualAxis(js, SDL_CONTROLLER_AXIS_TRIGGERLEFT, -32768) == 0);
        assert(SDL_JoystickSetVirtualAxis(js, SDL_CONTROLLER_AXIS_TRIGGERRIGHT, 32767) == 0);
        PadSample sample = pad_read();
        assert(sample.buttons == (1 | (1<<7) | (1<<9) | (1<<15)));
        for (int j = 0; j < 4; j++) assert(sample.axes[j] == (j+1)*48);
        assert(SDL_JoystickSetVirtualButton(js, SDL_CONTROLLER_BUTTON_A, SDL_RELEASED) == 0);
        assert(!(pad_read().buttons & 1));
        assert(SDL_JoystickDetachVirtual(index) == 0);
        assert(!pad_read().family && !pad);
    }
    SDL_QuitSubSystem(SDL_INIT_GAMECONTROLLER);
    puts("SDL virtual gamepad passed: sticks, buttons, trigger, detach, reconnect");
}
#endif
