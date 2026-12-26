// An unconfigured checkout always runs with fictional data in the browser.
const url = import.meta.env.VITE_SUPABASE_URL?.trim().replace(/\/+$/, '')
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()
const preview = import.meta.env.DEV && new URLSearchParams(window.location.search).has('demo')

export const isDemo = preview || !url || !key
export const projectUrl = isDemo ? 'https://carelink.invalid' : url
export const publishableKey = isDemo ? '' : key
