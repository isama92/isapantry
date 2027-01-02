// Puts the theme on the page before the first paint, because the bundle comes too late for that.
// A file and not an inline script, so that a Content-Security-Policy can forbid those.
// src/lib/theme.ts takes over from here, and a test holds the two together.
;(function () {
  // With the colour of the page, for the status bar of an installed app.
  var THEMES = {
    latte: '#e6e9ef',
    frappe: '#292c3c',
    macchiato: '#1e2030',
    mocha: '#181825',
  }
  var theme = null
  var accent = null
  try {
    theme = localStorage.getItem('isapantry-theme')
    accent = localStorage.getItem('isapantry-accent')
  } catch {
    // Storage is blocked, so it is the default.
  }
  if (theme === 'device') {
    theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'mocha' : 'latte'
  } else if (!theme || !Object.hasOwn(THEMES, theme)) {
    theme = 'latte'
  }
  var root = document.documentElement
  root.dataset.theme = theme
  // An unknown accent is flamingo in index.css.
  root.dataset.accent = accent || 'flamingo'
  root.classList.toggle('dark', theme !== 'latte')
  document.querySelector('meta[name="theme-color"]').content = THEMES[theme]
})()
