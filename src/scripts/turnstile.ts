type TurnstileApi = {
    render(el: HTMLElement, opts: {sitekey: string; action: string; theme: 'dark'; size: 'flexible'}): string;
    getResponse(widgetId: string): string | undefined;
    reset(widgetId: string): void;
};

const SITE_KEY = import.meta.env.PUBLIC_TURNSTILE_SITE_KEY as string | undefined; // public Turnstile site key, the secret is TURNSTILE_SECRET on the server
export const CAPTCHA_PENDING_MSG = 'Please complete the human verification first.'; // shown when submitting before the widget is solved

let apiLoaded: Promise<TurnstileApi> | null = null; // shared script load for all widgets on the page

/** Loads the Turnstile script once and resolves with its global API. */
function loadApi(): Promise<TurnstileApi> {
    apiLoaded ??= new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        script.async = true;
        script.onload = () => resolve((window as unknown as {turnstile: TurnstileApi}).turnstile);
        script.onerror = () => reject(new Error('Turnstile failed to load.'));
        document.head.appendChild(script);
    });
    return apiLoaded;
}

/** Renders a Turnstile widget whose single-use token the register endpoint verifies; call reset() after every request. */
export function mountTurnstile(container: HTMLElement | null, action: string) {
    let api: TurnstileApi | undefined;
    let widgetId: string | undefined;
    if (SITE_KEY && container) {
        loadApi()
            .then((loaded) => {
                api = loaded;
                widgetId = loaded.render(container, {sitekey: SITE_KEY, action, theme: 'dark', size: 'flexible'});
            })
            .catch(() => {});
    }
    const token = () => (widgetId !== undefined ? api?.getResponse(widgetId) : undefined) ?? '';
    return {
        token,
        missing: () => Boolean(SITE_KEY && container) && !token(),
        reset: () => { if (widgetId !== undefined) api?.reset(widgetId); },
    };
}
