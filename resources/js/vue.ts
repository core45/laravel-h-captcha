import {
    computed,
    defineComponent,
    h,
    onBeforeUnmount,
    onMounted,
    ref,
    watch,
} from 'vue';
import type { PropType } from 'vue';
import { HCaptchaError, mountHCaptcha } from './client.js';
import type {
    HCaptchaConfig,
    HCaptchaHandle,
    HCaptchaMessages,
    HCaptchaStatus,
    MountedHCaptcha,
} from './client.js';

export { HCaptchaError };
export type { HCaptchaConfig, HCaptchaHandle, HCaptchaMessages };

/**
 * The hCaptcha widget for Vue 3, with or without Inertia.
 *
 * The token goes into a hidden input, so a plain form and Inertia's <Form>
 * send it without extra code. With useForm, bind it with v-model. The
 * surrounding markup is server-rendered; the widget appears in the browser.
 *
 * Written with a render function so that no Vue compiler is needed.
 */
export const HCaptcha = defineComponent({
    name: 'HCaptcha',

    props: {
        /** `HCaptcha::clientProps()` from the server. */
        config: { type: Object as PropType<HCaptchaConfig>, required: true },
        /** The token. Written by the widget; use it with v-model. */
        modelValue: { type: String, default: '' },
        /** Name of the hidden input. Defaults to the configured field. */
        name: { type: String, default: undefined },
        /** Load nothing from hCaptcha until the surrounding form gets focus. */
        lazy: { type: Boolean, default: false },
        /** The form's submitting state. The widget resets when it ends. */
        processing: { type: Boolean, default: false },
        theme: { type: String, default: undefined },
        size: { type: String, default: undefined },
        messages: {
            type: Object as PropType<Partial<HCaptchaMessages>>,
            default: undefined,
        },
        statusClass: { type: String, default: 'hcaptcha-status' },
    },

    emits: {
        'update:modelValue': (token: string) => typeof token === 'string',
        expire: () => true,
        error: (code: string) => typeof code === 'string',
    },

    setup(props, { emit, expose }) {
        const container = ref<HTMLElement | null>(null);
        const input = ref<HTMLInputElement | null>(null);
        const status = ref<HCaptchaStatus>('idle');
        const theme = computed(() => props.theme ?? props.config.theme);
        const size = computed(() => props.size ?? props.config.size);

        let widget: MountedHCaptcha | null = null;

        const unmount = () => {
            widget?.destroy();
            widget = null;
            status.value = 'idle';
        };

        const mount = () => {
            unmount();

            if (!container.value) {
                return;
            }

            const { sitekey, scriptUrl, locale, tabindex, fakeToken } =
                props.config;

            widget = mountHCaptcha(container.value, {
                sitekey,
                scriptUrl,
                locale,
                theme: theme.value,
                size: size.value,
                tabindex,
                fakeToken,
                lazy: props.lazy,
                input: input.value,
                onToken: (token) => emit('update:modelValue', token),
                onExpire: () => emit('expire'),
                onError: (code) => emit('error', code),
                onStatus: (next) => {
                    status.value = next;
                },
            });
        };

        onMounted(mount);
        onBeforeUnmount(unmount);

        // One getter per value on purpose: Inertia hands over a new config
        // object on every visit, and that alone must not replace a widget the
        // visitor has already solved.
        watch(
            [
                () => props.config.sitekey,
                () => props.config.scriptUrl,
                () => props.config.locale,
                () => props.config.tabindex,
                () => props.config.fakeToken,
                () => props.lazy,
                theme,
                size,
            ],
            mount,
            { flush: 'post' },
        );

        watch(
            () => props.processing,
            (processing, wasProcessing) => {
                if (wasProcessing && !processing) {
                    widget?.reset();
                }
            },
        );

        const handle: HCaptchaHandle = {
            reset: () => widget?.reset(),
            execute: () =>
                widget?.execute() ??
                Promise.reject(new HCaptchaError('not-mounted')),
        };

        expose(handle);

        return () => {
            const messages = { ...props.config.messages, ...props.messages };

            return h('div', [
                h('div', { ref: container, 'data-hcaptcha-container': '' }),
                h('input', {
                    ref: input,
                    type: 'hidden',
                    name: props.name ?? props.config.field,
                }),
                h(
                    'p',
                    {
                        role: 'status',
                        'aria-live': 'polite',
                        class: props.statusClass,
                    },
                    status.value === 'idle' ? '' : messages[status.value],
                ),
            ]);
        };
    },
});

export default HCaptcha;
