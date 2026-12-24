<?php

declare(strict_types=1);

use Core45\HCaptcha\Facades\HCaptcha;
use Core45\HCaptcha\HCaptchaServiceProvider;
use Core45\HCaptcha\Testing\FakeVerifier;
use Core45\HCaptcha\Tests\TestCase;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\ServiceProvider;

beforeEach(function (): void {
    app()->setLocale('en');
});

it('returns exactly what a component needs and nothing else', function (): void {
    expect(HCaptcha::clientProps())->toBe([
        'sitekey' => TestCase::TEST_SITEKEY,
        'field' => 'h-captcha-response',
        'scriptUrl' => 'https://js.hcaptcha.com/1/api.js',
        'locale' => 'en',
        'theme' => 'light',
        'size' => 'normal',
        'tabindex' => null,
        'fakeToken' => null,
        'messages' => [
            'error' => __('hcaptcha::hcaptcha.widget_error'),
            'pending' => __('hcaptcha::hcaptcha.widget_pending'),
        ],
    ]);
});

it('never contains a secret', function (): void {
    config()->set('hcaptcha.secret', 'global-secret-value');
    config()->set('hcaptcha.profiles.marketing', ['sitekey' => 'marketing-sitekey', 'secret' => 'marketing-secret-value']);

    expect(json_encode([HCaptcha::clientProps(), HCaptcha::clientProps('marketing')], JSON_THROW_ON_ERROR))
        ->not->toContain('secret-value');
});

it('uses the sitekey of a named profile', function (): void {
    config()->set('hcaptcha.profiles.marketing', ['sitekey' => 'marketing-sitekey']);

    expect(HCaptcha::clientProps('marketing')['sitekey'])->toBe('marketing-sitekey');
});

it('throws for an unknown profile', function (): void {
    HCaptcha::clientProps('does-not-exist');
})->throws(InvalidArgumentException::class);

it('lets the caller override the widget attributes with or without the data prefix', function (): void {
    $props = HCaptcha::clientProps(null, ['theme' => 'dark', 'data-size' => 'invisible', 'tabindex' => 4]);

    expect($props)->toMatchArray(['theme' => 'dark', 'size' => 'invisible', 'tabindex' => '4']);
});

it('follows the application locale when the props are built', function (): void {
    app()->setLocale('pl');

    $props = HCaptcha::clientProps();

    expect($props['locale'])->toBe('pl')
        ->and($props['messages']['error'])->toBe(__('hcaptcha::hcaptcha.widget_error', [], 'pl'))
        ->and($props['messages']['error'])->not->toBe(__('hcaptcha::hcaptcha.widget_error', [], 'en'));
});

it('writes a regional locale the way hCaptcha expects it', function (): void {
    app()->setLocale('pt_BR');

    expect(HCaptcha::clientProps()['locale'])->toBe('pt-BR');
});

it('gives no script URL when the application renders the script itself', function (): void {
    config()->set('hcaptcha.script.enabled', false);

    expect(HCaptcha::clientProps()['scriptUrl'])->toBeNull();
});

it('degrades to a null sitekey and logs it when none is configured', function (): void {
    config()->set('hcaptcha.sitekey', null);
    config()->set('app.debug', false);
    Log::spy();

    expect(HCaptcha::clientProps()['sitekey'])->toBeNull();

    Log::shouldHaveReceived('warning')->once();
});

it('hands over the fake token only while the fake verifier is bound', function (): void {
    config()->set('hcaptcha.sitekey', null);
    HCaptcha::fake();

    expect(HCaptcha::clientProps()['fakeToken'])->toBe(FakeVerifier::TOKEN);
});

it('publishes the client together with one component per tag', function (string $tag, string $component): void {
    $paths = ServiceProvider::pathsToPublish(HCaptchaServiceProvider::class, $tag);

    expect(array_map(basename(...), array_values($paths)))->toBe(['client.js', 'client.d.ts', $component]);

    foreach (array_keys($paths) as $source) {
        expect($source)->toBeFile();
    }
})->with([
    'React' => ['hcaptcha-react', 'react.tsx'],
    'Vue' => ['hcaptcha-vue', 'vue.ts'],
]);
