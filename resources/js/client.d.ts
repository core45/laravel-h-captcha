/** What `HCaptcha::clientProps()` returns. Holds nothing secret. */
export type HCaptchaConfig = {
    /** Null when no usable site key is configured; no widget renders then. */
    sitekey: string | null;
    /** Name of the POST field the server validates. */
    field: string;
    /** Null when the application renders hCaptcha's script tag itself. */
    scriptUrl: string | null;
    locale: string | null;
    theme: string | null;
    size: string | null;
    tabindex: string | null;
    /** Set only while `HCaptcha::fake()` is in force. */
    fakeToken: string | null;
    messages: HCaptchaMessages;
};

export type HCaptchaMessages = {
    error: string;
    pending: string;
};

export type HCaptchaStatus = 'idle' | 'pending' | 'error';

/** What a component exposes through its ref. */
export type HCaptchaHandle = {
    /** Clear the token and the widget. A token works once. */
    reset(): void;
    /**
     * Run the challenge and resolve with the token, which is in the hidden
     * input by then. Rejects with an HCaptchaError; its code is `cancelled`
     * when the widget was reset or removed meanwhile. Required for
     * `size: 'invisible'`, optional for a visible widget.
     */
    execute(): Promise<string>;
};

export type MountedHCaptcha = HCaptchaHandle & {
    destroy(): void;
};

export type MountHCaptchaOptions = Partial<
    Omit<HCaptchaConfig, 'field' | 'messages'>
> & {
    /** Wait for the first focus inside the surrounding form. */
    lazy?: boolean | undefined;
    /** Hidden input that receives the token. */
    input?: HTMLInputElement | null | undefined;
    /** Called with the token, and with an empty string once it is gone. */
    onToken?: ((token: string) => void) | undefined;
    onExpire?: (() => void) | undefined;
    onError?: ((code: string) => void) | undefined;
    onStatus?: ((status: HCaptchaStatus) => void) | undefined;
};

export class HCaptchaError extends Error {
    constructor(code: string);
    /** hCaptcha's own error code, or one of this module's. */
    readonly code: string;
}

export function loadHCaptcha(options?: {
    scriptUrl?: string | null;
    locale?: string | null;
}): Promise<unknown>;

export function mountHCaptcha(
    container: HTMLElement,
    options: MountHCaptchaOptions,
): MountedHCaptcha;
