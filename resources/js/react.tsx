import {
    forwardRef,
    useEffect,
    useImperativeHandle,
    useRef,
    useState,
} from 'react';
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

export type HCaptchaProps = {
    /** `HCaptcha::clientProps()` from the server. */
    config: HCaptchaConfig;
    /** Name of the hidden input. Defaults to the configured field. */
    name?: string | undefined;
    /** Load nothing from hCaptcha until the surrounding form gets focus. */
    lazy?: boolean | undefined;
    /** The form's submitting state. The widget resets when it ends. */
    processing?: boolean | undefined;
    theme?: string | undefined;
    size?: string | undefined;
    messages?: Partial<HCaptchaMessages> | undefined;
    className?: string | undefined;
    statusClassName?: string | undefined;
    /** Called with the token, and with an empty string once it is gone. */
    onToken?: ((token: string) => void) | undefined;
    onExpire?: (() => void) | undefined;
    onError?: ((code: string) => void) | undefined;
};

/**
 * The hCaptcha widget for React 18 and 19, with or without Inertia.
 *
 * The token goes into a hidden input, so a plain form and Inertia's <Form>
 * send it without extra code. With useForm, copy it through onToken. The
 * surrounding markup is server-rendered; the widget appears in the browser.
 */
export const HCaptcha = forwardRef<HCaptchaHandle, HCaptchaProps>(
    function HCaptcha(props, ref) {
        const { config, lazy = false, processing = false } = props;
        const { sitekey, scriptUrl, locale, tabindex, fakeToken } = config;
        const theme = props.theme ?? config.theme;
        const size = props.size ?? config.size;

        const containerRef = useRef<HTMLDivElement>(null);
        const inputRef = useRef<HTMLInputElement>(null);
        const widgetRef = useRef<MountedHCaptcha | null>(null);
        const wasProcessingRef = useRef(false);
        const callbacksRef = useRef(props);
        const [status, setStatus] = useState<HCaptchaStatus>('idle');

        // Before the mount effect, which may call back straight away.
        useEffect(() => {
            callbacksRef.current = props;
        });

        // Primitive dependencies on purpose: Inertia hands over a new config
        // object on every visit, and that alone must not replace a widget the
        // visitor has already solved.
        useEffect(() => {
            if (!containerRef.current) {
                return;
            }

            const widget = mountHCaptcha(containerRef.current, {
                sitekey,
                scriptUrl,
                locale,
                theme,
                size,
                tabindex,
                fakeToken,
                lazy,
                input: inputRef.current,
                onToken: (token) => callbacksRef.current.onToken?.(token),
                onExpire: () => callbacksRef.current.onExpire?.(),
                onError: (code) => callbacksRef.current.onError?.(code),
                onStatus: setStatus,
            });

            widgetRef.current = widget;

            return () => {
                widget.destroy();
                widgetRef.current = null;
                setStatus('idle');
            };
        }, [
            sitekey,
            scriptUrl,
            locale,
            theme,
            size,
            tabindex,
            fakeToken,
            lazy,
        ]);

        useEffect(() => {
            if (wasProcessingRef.current && !processing) {
                widgetRef.current?.reset();
            }

            wasProcessingRef.current = processing;
        }, [processing]);

        useImperativeHandle(
            ref,
            () => ({
                reset: () => widgetRef.current?.reset(),
                execute: () =>
                    widgetRef.current?.execute() ??
                    Promise.reject(new HCaptchaError('not-mounted')),
            }),
            [],
        );

        const messages = { ...config.messages, ...props.messages };

        return (
            <div className={props.className}>
                <div ref={containerRef} data-hcaptcha-container="" />
                <input
                    ref={inputRef}
                    type="hidden"
                    name={props.name ?? config.field}
                />
                <p
                    role="status"
                    aria-live="polite"
                    className={props.statusClassName ?? 'hcaptcha-status'}
                >
                    {status === 'idle' ? '' : messages[status]}
                </p>
            </div>
        );
    },
);

export default HCaptcha;
