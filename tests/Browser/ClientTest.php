<?php

declare(strict_types=1);

use Core45\HCaptcha\Facades\HCaptcha;
use Core45\HCaptcha\Testing\FakeVerifier;
use Illuminate\Support\Facades\Blade;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\HtmlString;
use Pest\Browser\Api\AwaitableWebpage;
use Pest\Browser\Api\Webpage;

/*
 * resources/js/client.js, the module behind the React and Vue components,
 * loaded into the page exactly as it ships. The components themselves are thin
 * and need a framework to run, which this package deliberately does not
 * install.
 */

/**
 * A page with one form, the module on `window.client`, and `window.mount()`
 * creating a widget whose callbacks are recorded in `window.seen`.
 *
 * @param  array<string, mixed>  $options
 */
function clientPage(array $options = [], string $before = ''): string
{
    $options = [...HCaptcha::clientProps(), ...$options];

    return view('hcaptcha-tests::layouts.plain', [
        'content' => new HtmlString($before.'
            <form id="form"><input id="email"><div id="container"></div><input type="hidden" id="token"></form>
            <button id="outside">outside</button>
            <script type="module">
                import * as client from "/_hcaptcha-tests/client.js";

                window.client = client;
                window.seen = { tokens: [], errors: [], statuses: [], expired: 0 };
                window.mount = (extra = {}) => window.widget = client.mountHCaptcha(document.getElementById("container"), {
                    ...'.json_encode($options, JSON_THROW_ON_ERROR | JSON_HEX_TAG).',
                    input: document.getElementById("token"),
                    onToken: (token) => window.seen.tokens.push(token),
                    onError: (code) => window.seen.errors.push(code),
                    onStatus: (status) => window.seen.statuses.push(status),
                    onExpire: () => { window.seen.expired += 1; },
                    ...extra,
                });
                document.body.dataset.ready = "1";
            </script>'),
    ])->render();
}

function openClientPage(string $url = '/client'): Webpage|AwaitableWebpage
{
    return visit($url)->assertPresent('body[data-ready="1"]');
}

const CHECKBOX = '#container [data-fake-hcaptcha-checkbox]';

beforeEach(function (): void {
    Route::get('/_hcaptcha-tests/client.js', fn () => response(
        (string) file_get_contents(dirname(__DIR__, 2).'/resources/js/client.js'),
        200,
        ['Content-Type' => 'application/javascript'],
    ));
    Route::get('/client', fn (): string => clientPage());
});

it('requests the SDK only when a widget is mounted, and only once', function (): void {
    $page = openClientPage()->assertScript('window.hcaptcha === undefined', true);

    $page->script('() => { mount(); mount(); }');

    $page->assertPresent(CHECKBOX)
        ->assertScript('window.__fakeHCaptcha.loads', 1)
        ->assertScript('Object.keys(window.__fakeHCaptcha.widgets).length', 2)
        ->assertNoJavaScriptErrors();
});

it('asks the SDK for explicit rendering in the page language', function (): void {
    $page = openClientPage();
    $page->script('() => { mount({ locale: "pl" }); }');

    $page->assertPresent(CHECKBOX)
        ->assertScript('new URL(document.querySelector("script[src*=fake-api]").src).searchParams.get("render")', 'explicit')
        ->assertScript('new URL(document.querySelector("script[src*=fake-api]").src).searchParams.get("hl")', 'pl')
        ->assertScript('Object.values(window.__fakeHCaptcha.widgets)[0].params.hl', 'pl');
});

it('puts a solved token into the hidden input and clears it on expiry', function (): void {
    $page = openClientPage();
    $page->script('() => { mount(); }');
    $page->assertPresent(CHECKBOX)->click(CHECKBOX)->assertValueIsNot('#token', '');

    $page->script('() => { Object.values(window.__fakeHCaptcha.widgets)[0].params["expired-callback"](); }');

    $page->assertValue('#token', '')
        ->assertScript('window.seen.expired', 1)
        ->assertScript('window.seen.tokens.length === 3 && window.seen.tokens[2] === ""', true);
});

it('resets the spent token and lets the visitor solve again', function (): void {
    $page = openClientPage();
    $page->script('() => { mount(); }');
    $page->assertPresent(CHECKBOX)->click(CHECKBOX)->assertValueIsNot('#token', '');

    $page->script('() => { window.firstToken = window.seen.tokens[1]; window.widget.reset(); }');
    $page->assertValue('#token', '')
        ->assertScript('Object.values(window.__fakeHCaptcha.widgets)[0].resets', 1)
        ->click(CHECKBOX)
        ->assertValueIsNot('#token', '')
        ->assertScript('document.getElementById("token").value !== window.firstToken', true);
});

it('waits for focus inside the form when it is lazy', function (): void {
    $page = openClientPage();
    $page->script('() => { mount({ lazy: true }); }');

    $page->click('#outside')
        ->wait(0.2)
        ->assertScript('window.hcaptcha === undefined', true)
        ->click('#email')
        ->assertPresent(CHECKBOX);
});

it('loads at once when it is lazy but the form already has the focus', function (): void {
    $page = openClientPage()->click('#email');
    $page->script('() => { mount({ lazy: true }); }');

    $page->assertPresent(CHECKBOX);
});

it('survives mount, unmount and mount in the same container', function (): void {
    $page = openClientPage();
    $page->script('() => { mount(); window.widget.destroy(); mount(); }');

    $page->assertPresent(CHECKBOX)
        ->assertScript('Object.keys(window.__fakeHCaptcha.widgets).length', 1)
        ->assertScript('document.getElementById("container").children.length', 1)
        ->assertScript('window.seen.errors.length', 0)
        ->assertNoJavaScriptErrors();
});

it('removes the widget from the SDK and the page when it is destroyed', function (): void {
    $page = openClientPage();
    $page->script('() => { mount(); }');
    $page->assertPresent(CHECKBOX);

    $page->script('() => { window.widget.destroy(); }');

    $page->assertScript('Object.keys(window.__fakeHCaptcha.widgets).length', 0)
        ->assertScript('document.getElementById("container").children.length', 0);
});

it('drops the token of a previous widget when another is mounted', function (): void {
    $page = openClientPage();
    $page->script('() => { mount(); }');
    $page->assertPresent(CHECKBOX)->click(CHECKBOX)->assertValueIsNot('#token', '');

    $page->script('() => { window.widget.destroy(); mount({ theme: "dark" }); }');

    $page->assertValue('#token', '')
        ->assertScript('window.seen.tokens.at(-1)', '');
});

it('has the token in the input by the time execute() resolves', function (): void {
    $page = openClientPage();

    $matches = $page->script('async () => {
        mount({ size: "invisible" });
        const token = await window.widget.execute();

        return token !== "" && document.getElementById("token").value === token;
    }');

    expect($matches)->toBeTrue();
    $page->assertScript('window.seen.statuses.join()', 'pending,idle');
});

it('shares one challenge between overlapping execute() calls', function (): void {
    $page = openClientPage();

    $page->script('async () => {
        mount({ size: "invisible" });
        window.results = await Promise.all([window.widget.execute(), window.widget.execute()]);
    }');

    $page->assertScript('window.results[0] === window.results[1]', true)
        ->assertScript('window.__fakeHCaptcha.tokens', 1);
});

it('reports a failed challenge once and rejects with its code', function (): void {
    $page = openClientPage();

    $code = $page->script('async () => {
        mount({ size: "invisible" });
        await window.widget.execute();
        window.widget.reset();
        window.__fakeHCaptcha.failNext = "challenge-closed";

        return window.widget.execute().catch((error) => error instanceof window.client.HCaptchaError ? error.code : "other");
    }');

    expect($code)->toBe('challenge-closed');
    $page->assertScript('window.seen.errors.join()', 'challenge-closed')
        ->assertScript('window.seen.statuses.at(-1)', 'error')
        ->assertValue('#token', '');
});

it('rejects a challenge that resolves without a token', function (): void {
    $page = openClientPage();

    $code = $page->script('async () => {
        mount({ size: "invisible" });
        await window.widget.execute();
        window.widget.reset();
        window.__fakeHCaptcha.emptyNext = true;

        return window.widget.execute().catch((error) => error.code);
    }');

    expect($code)->toBe('no-token');
});

it('cancels a running challenge on reset and ignores its token', function (): void {
    $page = openClientPage();

    $code = $page->script('async () => {
        mount({ size: "invisible" });
        await window.widget.execute();
        window.widget.reset();
        window.__fakeHCaptcha.hold = true;

        const first = window.widget.execute().catch((error) => error.code);
        await new Promise((resolve) => setTimeout(resolve, 20));
        window.widget.reset();
        window.__fakeHCaptcha.release("fake-widget-1");

        return first;
    }');

    expect($code)->toBe('cancelled');
    $page->assertValue('#token', '')
        ->assertScript('window.seen.errors.length', 0)
        ->assertScript('window.seen.statuses.at(-1)', 'idle');
});

it('starts a fresh challenge after a cancelled one', function (): void {
    $page = openClientPage();

    $result = $page->script('async () => {
        mount({ size: "invisible" });
        await window.widget.execute();
        window.widget.reset();
        window.__fakeHCaptcha.hold = true;

        const first = window.widget.execute().catch((error) => error.code);
        window.widget.reset();
        const second = window.widget.execute();
        await new Promise((resolve) => setTimeout(resolve, 20));
        window.__fakeHCaptcha.release("fake-widget-1");

        return (await first) + "," + ((await second) === document.getElementById("token").value);
    }');

    expect($result)->toBe('cancelled,true');
});

it('settles execute() when the widget is destroyed during the challenge', function (): void {
    $page = openClientPage();

    $code = $page->script('async () => {
        mount({ size: "invisible" });
        await window.widget.execute();
        window.widget.reset();
        window.__fakeHCaptcha.hold = true;

        const attempt = window.widget.execute().catch((error) => error.code);
        await new Promise((resolve) => setTimeout(resolve, 20));
        window.widget.destroy();

        return attempt;
    }');

    expect($code)->toBe('cancelled');
});

it('opens no challenge for an attempt cancelled while the SDK was loading', function (): void {
    $page = openClientPage();

    $code = $page->script('async () => {
        mount({ size: "invisible" });
        const attempt = window.widget.execute().catch((error) => error.code);
        window.widget.reset();

        return attempt;
    }');

    expect($code)->toBe('cancelled');
    $page->assertPresent('#container iframe')->assertScript('window.__fakeHCaptcha.tokens', 0);
});

it('keeps the pending status until the challenge is solved', function (): void {
    Route::get('/held-api.js', fn () => response(
        file_get_contents(dirname(__DIR__, 2).'/resources/js/fake-api.js').'; window.__fakeHCaptcha.hold = true;',
        200,
        ['Content-Type' => 'application/javascript'],
    ));

    $page = openClientPage();
    $page->script('() => { mount({ size: "invisible", scriptUrl: "/held-api.js" }); window.widget.execute(); }');

    $page->assertPresent('#container iframe')
        ->wait(0.1)
        ->assertScript('window.seen.statuses.join()', 'pending');

    $page->script('() => { window.__fakeHCaptcha.release("fake-widget-1"); }');

    $page->assertValueIsNot('#token', '')
        ->assertScript('window.seen.statuses.join()', 'pending,idle');
});

it('never touches another widget when the SDK refuses to render', function (): void {
    Route::get('/client-and-blade', fn (): string => clientPage(before: Blade::render('<x-hcaptcha />')));

    $page = openClientPage('/client-and-blade')->assertPresent('#hcaptcha-page-1 [data-fake-hcaptcha-checkbox]');
    $page->script('() => { window.__fakeHCaptcha.refuseRender = true; mount(); }');
    $page->wait(0.2)->assertScript('window.seen.errors.join()', 'render-failed');

    $page->script('() => { window.widget.reset(); window.widget.destroy(); }');

    $page->assertScript('Object.keys(window.__fakeHCaptcha.widgets).join()', 'fake-widget-1')
        ->assertScript('window.__fakeHCaptcha.widgets["fake-widget-1"].resets', 0);
});

it('replaces a widget whose frame never loaded', function (): void {
    $page = openClientPage();
    $page->script('() => { mount(); }');
    $page->assertPresent(CHECKBOX);

    $page->script('() => {
        window.__fakeHCaptcha.widgets["fake-widget-1"].params["error-callback"]("challenge-error");
        window.widget.reset();
    }');

    $page->wait(0.2)
        ->assertScript('Object.keys(window.__fakeHCaptcha.widgets).join()', 'fake-widget-2')
        ->click(CHECKBOX)
        ->assertValueIsNot('#token', '');
});

it('follows a reset of the surrounding form', function (): void {
    $page = openClientPage();
    $page->script('() => { mount(); }');
    $page->assertPresent(CHECKBOX)->click(CHECKBOX)->assertValueIsNot('#token', '');

    $page->script('() => { document.getElementById("form").reset(); }');

    $page->assertValue('#token', '')
        ->assertScript('window.seen.tokens.at(-1)', '')
        ->assertScript('window.__fakeHCaptcha.widgets["fake-widget-1"].resets', 1);
});

it('clears a token that something else wrote back into the input', function (): void {
    $page = openClientPage();
    $page->script('() => { mount(); }');
    $page->assertPresent(CHECKBOX);

    $page->script('() => { document.getElementById("token").value = "spent"; window.widget.reset(); }');

    $page->assertValue('#token', '');
});

it('tells the application at mount that there is no token yet', function (): void {
    $page = openClientPage();
    $page->script('() => { mount(); }');

    $page->assertScript('window.seen.tokens.length === 1 && window.seen.tokens[0] === ""', true);
});

it('shows a lazy widget after a submit that never focused the form', function (): void {
    $page = openClientPage();
    $page->script('() => { mount({ lazy: true }); window.widget.reset(); }');

    $page->assertPresent(CHECKBOX);
});

it('reports a blocked SDK and loads it again after a reset', function (): void {
    $blocked = true;

    Route::get('/flaky-api.js', function () use (&$blocked) {
        if ($blocked) {
            abort(503);
        }

        return response(
            (string) file_get_contents(dirname(__DIR__, 2).'/resources/js/fake-api.js'),
            200,
            ['Content-Type' => 'application/javascript'],
        );
    });

    $page = openClientPage();
    $page->script('() => { mount({ scriptUrl: "/flaky-api.js" }); }');
    $page->wait(0.5)
        ->assertScript('window.seen.errors.join()', 'script-error')
        ->assertScript('window.seen.statuses.at(-1)', 'error')
        ->assertScript('document.querySelector("script[src*=flaky-api]") === null', true);

    $blocked = false;
    $page->script('() => { window.widget.reset(); }');

    $page->assertPresent(CHECKBOX)->assertScript('window.seen.statuses.at(-1)', 'idle');
});

it('reuses the SDK a Blade widget on the same page has requested', function (): void {
    Route::get('/client-and-blade', fn (): string => clientPage(before: Blade::render('<x-hcaptcha />')));

    $page = openClientPage('/client-and-blade');
    $page->script('() => { mount(); }');

    $page->assertPresent(CHECKBOX)
        ->assertPresent('#hcaptcha-page-1 [data-fake-hcaptcha-checkbox]')
        ->assertScript('window.__fakeHCaptcha.loads', 1);
});

it('loads its own copy after a tag on the page failed', function (): void {
    Route::get('/client-and-dead-tag', fn (): string => clientPage(before: '<script type="text/plain" src="/missing-api.js" data-hcaptcha-sdk></script>'));

    $page = openClientPage('/client-and-dead-tag');
    $page->script('() => {
        mount();
        document.querySelector("script[data-hcaptcha-sdk]").dispatchEvent(new Event("error"));
    }');
    $page->wait(0.1)->assertScript('window.seen.errors.join()', 'script-error');

    $page->script('() => { window.widget.reset(); }');

    $page->assertPresent(CHECKBOX);
});

it('copies the nonce of the document onto the SDK tag', function (): void {
    Route::get('/client-csp', fn () => response(str_replace(
        '<script type="module">',
        '<script type="module" nonce="page-nonce">',
        clientPage(),
    ))->header('Content-Security-Policy', "script-src 'nonce-page-nonce' 'unsafe-eval'"));

    // The module itself is an import of a nonced script, so 'self' is needed
    // for it in browsers without 'strict-dynamic'; the SDK tag is what the
    // assertion below is about.
    $page = openClientPage('/client-csp');
    $page->script('() => { mount(); }');

    $page->assertPresent(CHECKBOX)
        ->assertScript('document.querySelector("script[src*=fake-api]").nonce', 'page-nonce');
});

it('renders a solved fake without the SDK while HCaptcha::fake() is in force', function (): void {
    HCaptcha::fake();
    config()->set('hcaptcha.sitekey', null);

    $page = openClientPage();
    $page->script('() => { mount(); }');

    $page->assertPresent(CHECKBOX)
        ->assertValue('#token', FakeVerifier::TOKEN)
        ->assertScript('window.hcaptcha === undefined', true);

    $page->script('() => { window.widget.reset(); }');
    $page->assertValue('#token', FakeVerifier::TOKEN);
});

it('mounts nothing without a sitekey', function (): void {
    config()->set('hcaptcha.sitekey', null);

    $page = openClientPage();

    expect($page->script('async () => { mount(); return window.widget.execute().catch((error) => error.code); }'))
        ->toBe('not-configured');

    $page->assertMissing(CHECKBOX)->assertScript('window.hcaptcha === undefined', true);
});
