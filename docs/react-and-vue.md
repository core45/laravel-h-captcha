# React and Vue

Since 3.1.0 the package ships an `HCaptcha` component for React (18 and 19) and for Vue 3. Both work with Inertia, with a plain form, and with server-side rendering.

The server side does not change: keep the [validation rule or the middleware](../README.md#validating) you would use with the Blade widget.

You do not need `<x-hcaptcha />` or any script tag. The component requests hCaptcha's script itself, once per page, when the first widget needs it.

## 1. Give the component its settings

`HCaptcha::clientProps()` returns everything the component needs: the sitekey, the field name, the language, the theme and size from `config/hcaptcha.php`, and the translated messages. It never contains the secret.

Pass it to the page that has the form:

```php
use Core45\HCaptcha\Facades\HCaptcha;

return Inertia::render('contact', [
    'captcha' => HCaptcha::clientProps(),
]);
```

Or share it with every page. Keep the closure: the application locale may not be set yet when `share()` runs.

```php
// app/Http/Middleware/HandleInertiaRequests.php
public function share(Request $request): array
{
    return [
        ...parent::share($request),
        'captcha' => fn (): array => HCaptcha::clientProps(),
    ];
}
```

Two optional arguments select a [credential profile](../README.md#named-credential-profiles) and override the widget's attributes:

```php
HCaptcha::clientProps('marketing', ['theme' => 'dark', 'size' => 'compact']);
```

## 2. Import the component

The files are TypeScript and are compiled by your own Vite build, so there is no npm package to install. Import them from `vendor/`, and a `composer update` updates them too:

```ts
import { HCaptcha } from '../../vendor/core45/laravel-h-captcha/resources/js/react';
import { HCaptcha } from '../../vendor/core45/laravel-h-captcha/resources/js/vue';
```

An alias keeps the path short:

```ts
// vite.config.ts
resolve: {
    alias: {
        '@laravel-hcaptcha': fileURLToPath(new URL('./vendor/core45/laravel-h-captcha/resources/js', import.meta.url)),
    },
},
```

```json
// tsconfig.json, compilerOptions
"paths": {
    "@laravel-hcaptcha/*": ["./vendor/core45/laravel-h-captcha/resources/js/*"]
}
```

`composer install` must run before the frontend build, because the build reads from `vendor/`.

To change the component, publish it instead. Published files are yours: publish again after an update to get fixes.

```bash
php artisan vendor:publish --tag=hcaptcha-react   # resources/js/vendor/hcaptcha/{client.js,client.d.ts,react.tsx}
php artisan vendor:publish --tag=hcaptcha-vue     # resources/js/vendor/hcaptcha/{client.js,client.d.ts,vue.ts}
```

## 3. Put it in the form

The component writes the token into a hidden input named after `hcaptcha.field` (`h-captcha-response`). A plain form and Inertia's `<Form>` therefore send it with no extra code.

A token works once. Pass the form's submitting state as `processing`, and the widget resets after every finished submit, successful or not.

### React

```tsx
import { Form, usePage } from '@inertiajs/react';
import { HCaptcha } from '@laravel-hcaptcha/react';

export default function Contact() {
    const { captcha } = usePage().props;

    return (
        <Form action="/contact" method="post">
            {({ errors, processing }) => (
                <>
                    <textarea name="message" />
                    <HCaptcha config={captcha} processing={processing} lazy />
                    <p>{errors['h-captcha-response']}</p>
                    <button disabled={processing}>Send</button>
                </>
            )}
        </Form>
    );
}
```

With `useForm`, copy the token into the form data:

```tsx
const form = useForm({ message: '', 'h-captcha-response': '' });

<HCaptcha
    config={captcha}
    processing={form.processing}
    onToken={(token) => form.setData('h-captcha-response', token)}
/>
```

`useForm` keeps the data of a successful submit as its new defaults, token included. If the form stays on the page after a success, call `form.reset()` in `onSuccess`.

### Vue

```vue
<script setup lang="ts">
import { useForm, usePage } from '@inertiajs/vue3';
import { HCaptcha } from '@laravel-hcaptcha/vue';

const page = usePage();
const form = useForm({ message: '', 'h-captcha-response': '' });
</script>

<template>
    <form @submit.prevent="form.post('/contact')">
        <textarea v-model="form.message" />
        <HCaptcha
            v-model="form['h-captcha-response']"
            :config="page.props.captcha"
            :processing="form.processing"
            lazy
        />
        <p>{{ form.errors['h-captcha-response'] }}</p>
        <button :disabled="form.processing">Send</button>
    </form>
</template>
```

Inside Inertia's `<Form>`, leave `v-model` out: the hidden input is enough.

## Props and events

| React | Vue | Meaning |
| --- | --- | --- |
| `config` | `config` | The result of `HCaptcha::clientProps()`. Required. |
| `processing` | `processing` | The form's submitting state. The widget resets when it changes from true to false. |
| `lazy` | `lazy` | Request nothing from hCaptcha until the visitor first focuses or touches the surrounding form. Good for pages where most visitors never use the form. |
| `name` | `name` | Name of the hidden input, when it differs from `hcaptcha.field`. |
| `theme`, `size` | `theme`, `size` | Override the values from `config`. |
| `messages` | `messages` | Override `error` and `pending`, for a language the package does not ship. |
| `className`, `statusClassName` | `class`, `status-class` | Classes for the wrapper and for the message below the widget. |
| `onToken(token)` | `v-model` | The token, and an empty string once it is gone. |
| `onExpire()` | `@expire` | The visitor waited too long and must solve again. |
| `onError(code)` | `@error` | hCaptcha's error code, or `script-error`, `script-timeout`, `render-failed`, `no-token` from the component. |

A ref gives you two methods: `reset()`, and `execute()`, which runs the challenge and resolves with the token.

`execute()` rejects with an `HCaptchaError` whose `code` says why: hCaptcha's code, such as `challenge-closed`, or `cancelled` when the widget was reset or removed meanwhile.

A new `config` object with the same values does not disturb a widget the visitor has already solved, so Inertia visits and partial reloads are safe. A changed sitekey, theme, size or language replaces the widget and clears its token.

## Invisible mode

An invisible widget has no checkbox, so your submit handler asks for the token. This differs from the Blade widget, which intercepts the form's submit event.

```tsx
const captchaRef = useRef<HCaptchaHandle>(null);
const submitting = useRef(false);

async function submit(event: React.FormEvent) {
    event.preventDefault();

    // form.processing is still false while the challenge is open, and a second
    // click would send the same single-use token twice.
    if (submitting.current) {
        return;
    }

    submitting.current = true;

    try {
        const token = await captchaRef.current!.execute();

        form.transform((data) => ({ ...data, 'h-captcha-response': token }));
        form.post('/contact');
    } catch {
        // The visitor closed the challenge, or it failed. The component shows the message.
    } finally {
        submitting.current = false;
    }
}

<HCaptcha ref={captchaRef} config={captcha} size="invisible" processing={form.processing} />
```

In Vue, use a template ref and the same `execute()`.

## Content Security Policy

The [directives](content-security-policy.md) are the same as for the Blade widget. The component copies the nonce of the first nonced script on the page onto hCaptcha's script tag, so `HCaptchaManager::nonceUsing()` is not needed for it.

If you render hCaptcha's script tag yourself, set `hcaptcha.script.enabled` to `false`. The component then waits for your tag instead of adding its own.

## Testing

While `HCaptcha::fake()` is in force, `clientProps()` carries a fake token. The component then loads nothing from hCaptcha and fills the hidden input at once, so a browser test can submit the form.

## What is tested

The shared client, `resources/js/client.js`, does the real work and is covered by the package's Chromium suite. The React and Vue components are thin wrappers around it. The package installs neither framework, so its CI does not run them; for each release that changes them they are checked by hand against React 18, React 19 and Vue 3, including server rendering, hydration and React's StrictMode.
