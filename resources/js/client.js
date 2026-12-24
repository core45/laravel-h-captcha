/*
 * Framework-neutral hCaptcha client behind react.tsx and vue.ts.
 *
 * Independent of bootstrap.js, which discovers Blade, Livewire and Filament
 * widgets from the DOM. A component framework owns its own DOM and knows
 * exactly when a widget appears and disappears, so here each widget is mounted
 * and destroyed explicitly, and the SDK is requested only once a widget needs
 * it. Nothing in this module touches `window` or `document` at import time, so
 * it is safe to import during server-side rendering.
 *
 * Plain JavaScript with a hand-written client.d.ts, so a browser can load it
 * as it is and the package's browser suite tests this exact file.
 */

const ONLOAD_CALLBACK = 'core45HCaptchaClientOnLoad';

const EXISTING_SDK_SELECTOR = 'script[data-hcaptcha-sdk], script[src*="hcaptcha.com/1/api.js"]';

const LOAD_TIMEOUT_MS = 20000;

const POLL_INTERVAL_MS = 50;

/** The SDK, once requested. Cleared on failure, so a later attempt retries. */
let loading = null;

/** Tags that failed. A retry must not wait for one of them again. */
const deadScripts = new WeakSet();

/** A failure with hCaptcha's own error code, or one of this module's. */
export class HCaptchaError extends Error {
    constructor(code) {
        super('hCaptcha: ' + code);
        this.name = 'HCaptchaError';
        this.code = code;
    }
}

function toError(reason, fallbackCode) {
    if (reason instanceof HCaptchaError) {
        return reason;
    }

    // hCaptcha rejects with a bare string code.
    return new HCaptchaError(typeof reason === 'string' && reason !== '' ? reason : fallbackCode);
}

function readySdk() {
    return window.hcaptcha && typeof window.hcaptcha.render === 'function' ? window.hcaptcha : null;
}

/**
 * Load hCaptcha's api.js once per page and resolve with its API.
 *
 * A tag that is already on the page (the Blade widget's, or one the
 * application renders itself) is waited for rather than duplicated. A null
 * `scriptUrl` means the application always renders its own tag.
 */
export function loadHCaptcha({ scriptUrl, locale } = {}) {
    // Before the readySdk() check: the SDK defines its global before it calls
    // onload, and only onload says that render() may be called.
    if (loading) {
        return loading;
    }

    const loaded = readySdk();

    if (loaded) {
        return Promise.resolve(loaded);
    }

    loading = new Promise((resolve, reject) => {
        const existing = Array.from(document.querySelectorAll(EXISTING_SDK_SELECTOR))
            .find((tag) => ! deadScripts.has(tag));
        let script = null;
        let poll = null;

        const settle = (callback) => {
            clearTimeout(timeout);
            clearInterval(poll);
            callback();
        };

        const fail = (code) => settle(() => {
            if (script) {
                script.remove();
            } else if (existing && scriptUrl) {
                deadScripts.add(existing);
            }

            reject(new HCaptchaError(code));
        });

        const succeed = () => {
            const sdk = readySdk();

            if (sdk) {
                settle(() => resolve(sdk));
            } else {
                fail('script-error');
            }
        };

        const timeout = setTimeout(() => fail('script-timeout'), LOAD_TIMEOUT_MS);

        if (existing || ! scriptUrl) {
            if (existing) {
                existing.addEventListener('error', () => fail('script-error'), { once: true });
            }

            poll = setInterval(() => {
                if (readySdk()) {
                    succeed();
                }
            }, POLL_INTERVAL_MS);

            return;
        }

        window[ONLOAD_CALLBACK] = succeed;

        const url = new URL(scriptUrl, window.location.href);
        url.searchParams.set('render', 'explicit');
        url.searchParams.set('onload', ONLOAD_CALLBACK);

        if (locale) {
            url.searchParams.set('hl', locale);
        }

        script = document.createElement('script');
        script.src = url.toString();
        script.async = true;
        script.addEventListener('error', () => fail('script-error'), { once: true });

        // The nonce belongs to the document's policy, not to the latest
        // server response: after a client-side visit those two differ. The
        // property, because browsers hide the attribute's value.
        const nonceSource = document.querySelector('script[nonce]');

        if (nonceSource && nonceSource.nonce) {
            script.nonce = nonceSource.nonce;
        }

        document.head.appendChild(script);
    });

    loading.catch(() => {
        loading = null;
    });

    return loading;
}

/**
 * Mount one widget into a container and return its handle.
 *
 * The widget is rendered into a child element created here, never into the
 * container itself: hCaptcha refuses to render twice into one element, and a
 * component that unmounts and mounts again (React's StrictMode does so on
 * purpose) keeps the same container.
 */
export function mountHCaptcha(container, options) {
    const {
        sitekey = null,
        scriptUrl = null,
        locale = null,
        theme = null,
        size = null,
        tabindex = null,
        fakeToken = null,
        lazy = false,
        input = null,
        onToken = () => {},
        onExpire = () => {},
        onError = () => {},
        onStatus = () => {},
    } = options;

    const host = document.createElement('div');
    container.appendChild(host);

    let destroyed = false;
    let sdk = null;
    let widgetId = null;
    let broken = false;
    let rendering = null;
    let executing = null;
    let cancelExecution = null;
    let token = '';
    let status = 'idle';
    let reportedCode = null;
    let stopWaiting = () => {};

    const form = container.closest('form');

    function setStatus(next) {
        if (destroyed || next === status) {
            return;
        }

        status = next;
        onStatus(next);
    }

    // The input is written here, synchronously, and not through component
    // state: whoever awaits execute() and then submits the form must find the
    // token already in place.
    function publish(next) {
        if (destroyed) {
            return;
        }

        // Even when the token is unchanged: a form library that resets the
        // form writes to the input behind our back.
        if (input) {
            input.value = next;
        }

        if (next === token) {
            return;
        }

        token = next;
        onToken(next);
    }

    function fail(code) {
        if (destroyed) {
            return;
        }

        reportedCode = code;
        publish('');
        setStatus('error');
        onError(code);
    }

    function render() {
        if (rendering) {
            return rendering;
        }

        stopWaiting();

        rendering = loadHCaptcha({ scriptUrl, locale })
            .then((loaded) => {
                if (destroyed) {
                    throw new HCaptchaError('destroyed');
                }

                const params = {
                    sitekey,
                    callback: (next) => {
                        publish(next);
                        setStatus('idle');
                    },
                    'expired-callback': () => {
                        publish('');

                        if (! destroyed) {
                            onExpire();
                        }
                    },
                    'chalexpired-callback': () => publish(''),
                    'error-callback': (reason) => {
                        const { code } = toError(reason, 'widget-error');

                        // Closing a challenge is no failure of the widget.
                        // Whoever awaits execute() still learns about it.
                        if (code === 'challenge-closed') {
                            return;
                        }

                        // The widget's own frame did not load, and the SDK
                        // cannot revive it: reset() has to replace it.
                        broken = broken || code === 'challenge-error';
                        fail(code);
                    },
                };

                Object.entries({ theme, size, tabindex, hl: locale }).forEach(([key, value]) => {
                    if (value !== null && value !== undefined && value !== '') {
                        params[key] = value;
                    }
                });

                let id;

                try {
                    id = loaded.render(host, params);
                } catch {
                    // Handled below, like a missing id.
                }

                // The SDK also refuses without throwing, for a malformed
                // sitekey for instance. Without an id every later call would
                // hit the first widget on the page instead of this one.
                if (id === undefined || id === null || id === '') {
                    host.replaceChildren();

                    throw new HCaptchaError('render-failed');
                }

                sdk = loaded;
                widgetId = id;
                broken = false;

                if (! executing) {
                    setStatus('idle');
                }
            })
            .catch((reason) => {
                const error = toError(reason, 'render-failed');

                rendering = null;

                // Reported here once, however many callers share the promise.
                fail(error.code);

                throw error;
            });

        return rendering;
    }

    function start() {
        render().catch(() => {});
    }

    function discard() {
        if (widgetId !== null && typeof sdk.remove === 'function') {
            try {
                sdk.remove(widgetId);
            } catch {
                // The SDK may already have dropped it.
            }
        }

        host.replaceChildren();
        widgetId = null;
        rendering = null;
    }

    // Neither reset() nor remove() of the SDK settles the promise of a running
    // challenge, and reset() even leaves the challenge open. So the attempt is
    // ended here, and its window closed, before the SDK can report a token
    // nobody is waiting for any more.
    function cancel() {
        if (! cancelExecution) {
            return;
        }

        cancelExecution();
        cancelExecution = null;
        executing = null;

        if (widgetId !== null && typeof sdk.close === 'function') {
            try {
                sdk.close(widgetId);
            } catch {
                // Nothing was open.
            }
        }
    }

    function reset() {
        if (destroyed) {
            return;
        }

        cancel();

        if (fakeToken) {
            publish('');
            publish(fakeToken);

            return;
        }

        if (broken) {
            discard();
        } else if (widgetId !== null) {
            try {
                sdk.reset(widgetId);
            } catch {
                // A widget the SDK no longer knows about has nothing to reset.
            }
        }

        publish('');
        setStatus('idle');

        // The SDK or the widget failed to load, or a lazy widget never saw a
        // focus event before the form was sent. The visitor is still here, so
        // do not leave them with a form nobody can send.
        if (sitekey && widgetId === null) {
            start();
        }
    }

    async function challenge(cancellation) {
        reportedCode = null;
        setStatus('pending');

        try {
            await Promise.race([render(), cancellation.promise]);

            // The race can still go to a widget that was ready already.
            if (cancellation.requested) {
                throw new HCaptchaError('cancelled');
            }

            const result = await Promise.race([
                sdk.execute(widgetId, { async: true }),
                cancellation.promise,
            ]);

            if (cancellation.requested) {
                throw new HCaptchaError('cancelled');
            }

            const next = result && typeof result === 'object' ? result.response : result;

            if (typeof next !== 'string' || next === '') {
                throw new HCaptchaError('no-token');
            }

            publish(next);
            setStatus('idle');

            return next;
        } catch (reason) {
            const error = toError(reason, 'challenge-failed');

            // A cancelled attempt says nothing about the current one, and
            // render() or error-callback may have reported this one already.
            if (! cancellation.requested && error.code !== reportedCode) {
                fail(error.code);
            }

            throw error;
        }
    }

    function execute() {
        if (destroyed) {
            return Promise.reject(new HCaptchaError('destroyed'));
        }

        if (token !== '') {
            return Promise.resolve(token);
        }

        if (! sitekey) {
            return Promise.reject(new HCaptchaError('not-configured'));
        }

        if (executing) {
            return executing;
        }

        const cancellation = { requested: false };

        cancellation.promise = new Promise((resolve, reject) => {
            cancelExecution = () => {
                cancellation.requested = true;
                reject(new HCaptchaError('cancelled'));
            };
        });
        cancellation.promise.catch(() => {});

        const attempt = challenge(cancellation).finally(() => {
            if (executing === attempt) {
                executing = null;
                cancelExecution = null;
            }
        });

        executing = attempt;

        return attempt;
    }

    function destroy() {
        if (destroyed) {
            return;
        }

        cancel();
        destroyed = true;
        stopWaiting();

        if (form) {
            form.removeEventListener('reset', reset);
        }

        discard();
        host.remove();
    }

    // What HCaptcha::fake() renders in Blade: a prefilled token, and a button
    // a browser test can click.
    function mountFake() {
        host.setAttribute('data-hcaptcha-fake', '');

        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = 'hCaptcha (fake)';
        button.setAttribute('data-fake-hcaptcha-checkbox', '');
        button.addEventListener('click', () => {
            publish(fakeToken);
            button.setAttribute('data-solved', 'true');
        });

        host.appendChild(button);
        publish(fakeToken);
    }

    // A token left behind by an earlier widget, or restored from the browser's
    // history, may still sit in the input or in the application's form state.
    // This widget cannot vouch for it.
    if (input) {
        input.value = '';
    }

    onToken('');

    // Inertia dispatches this event as well when its form is reset.
    if (form) {
        form.addEventListener('reset', reset);
    }

    if (fakeToken) {
        mountFake();
    } else if (sitekey) {
        if (lazy && form && ! form.contains(document.activeElement)) {
            // Safari does not focus a button that is clicked.
            const events = ['focusin', 'pointerdown'];

            events.forEach((name) => form.addEventListener(name, start));

            stopWaiting = () => {
                events.forEach((name) => form.removeEventListener(name, start));
            };
        } else {
            start();
        }
    }

    return { reset, execute, destroy };
}
