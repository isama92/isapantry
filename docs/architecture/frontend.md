# Frontend

- **Every request goes through `src/lib/api.ts`.** It adds the CSRF header, and a 401 during a
  session brings the user back to the login page.
- **The backend only speaks English.** A page passes its own translated text for the refusals that
  it expects to `errorMessage`. Field errors are translated in `src/lib/validationError.ts`.
- **Texts are in `src/i18n/locales/`.** A key that is missing in English is a type error, and a test
  compares the two languages. A new language also goes into `languages.ts` and into `Language` in
  `backend/app/schemas/user.py`.
- **The language belongs to the user** and is also remembered in the browser, for the login page.
- **`RequireAdmin` only hides pages.** The backend checks the rights on every request.
- **Some shadcn components were changed**, so updating them with the CLI undoes it. Buttons, inputs
  and selects are 50 pixels high, to be easy to touch. Focus is one rule for everything in
  `src/index.css`, and a hover never changes a colour that carries text.
- **`useLoad` loads what a page shows**, and `reload` asks again after a change. `ConfirmButton` is a
  button that asks first.
- **Only hides too:** the page of a household shows its settings to the owner alone, by the `role` in
  the answer. When that is out of date the backend refuses, and the page says so.
- **The login page sends people back to where they were, with the part after the `#`.** An invitation
  link needs it, because its token is there. During a single sign-on, `src/lib/sso.ts` keeps it in
  `sessionStorage`.
- **Why a single sign-on was refused** comes as a code in the address of the login page. The codes are
  in `src/lib/sso.ts`, and a code it does not know gets a general text.
- Tests render the whole application at an address with `renderApp` and answer its requests with
  `stubApi`, both in `src/test/utils.tsx`.

## The shell

- **Two tabs, and a page behind the second.** `Tabs` is a bar at the bottom of a phone and a column
  on a screen of 768 pixels and wider. Only what people use every day gets a tab. Profile, households,
  users and signing out are on the page "More".
- **Part 2 adds List and Add between Pantry and More**, so the two that are there keep their place.
  Scanning belongs behind Add. A search field for the pantry goes right above the tabs, within reach of
  the thumb. Do not add a tab before its page exists.
- **`--tabs-height` and `--tabs-width`** are what the tabs take away from the page, with the safe area
  of a phone with a notch included. The page is padded with them, and `scroll-padding-bottom` keeps
  what has the focus from ending up behind the bar.
- **Start a page with `PageTitle`, and put what is on it in a `Card`.** `RowLink` is a row in a list
  that opens a page.

## Themes

- **Four themes of Catppuccin and fourteen accents, chosen apart from each other.** They are saved on
  the account as plain strings, and null means no choice: Latte in flamingo, also on the login page
  and on a dark device. Sending null to the API brings that default back. For the language null still
  means "leave it".
- **Following the device is a choice like any other**, saved as `device`. It shows Latte or Mocha, and
  changes along with the device. It is a `ThemeChoice` and not a `Theme`, because it has no colours.
- **The default is written down in three places too**: `themes.ts`, `theme-init.js` and the accent at the
  top of `index.css`. The colour of the page in Latte is also in `index.html` and the manifest.
- **The sets are written down in three places**: `src/lib/themes.ts`, `backend/app/schemas/user.py`
  and the blocks in `src/index.css`. `public/theme-init.js` only knows the themes, with the colour of
  the page for the status bar. Tests compare all of it except the backend.
- **The browser remembers them too**, for the login page and the first paint. `theme-init.js` runs
  before the page is painted, and `src/lib/theme.ts` takes over from it. It is a file, because an
  inline script would need an exception in the Content-Security-Policy.
- **The account wins.** `adopt` in `AuthProvider` applies what it says, also when that is nothing, so
  that nobody keeps the theme of whoever signed in before them.
- **Three colours per accent.** `primary` is the accent itself, for areas. `primary-strong` is for
  text, icons, lines and focus, and is a darker shade in Latte, where the accents are too light.
  `primary-tint` is a light wash, with `foreground` on top.
- **`src/lib/contrast.test.ts` calculates WCAG 2.1 AA for all 56 combinations** from the real
  stylesheet. A new pair of colours on the screen also goes into its list. It reads only hex colours,
  `var()` and `color-mix()` in srgb.
- **An accent can be red or peach.** So an error has an icon, and a destructive button is an outline
  while the main button is filled. Expiry dates in part 2 need words or an icon as well.

- **Save the profile with `saveProfile`** from `useAuth`, never with a request of your own. It sends one
  change after the other, shows a theme at once, puts it back after an error, and ignores an answer that
  comes after signing out.

## Installing

- **No service worker.** Browsers install an app from their menu without one, and Chrome reports no
  problem. Chrome may not offer it by itself. A worker would only add an offline page, with the risk of
  keeping household data on the device. Should one come after all, it must never cache `/api/`, and
  isachore describes the other mistakes to avoid.
- **The icon is `public/favicon.svg`**, and the PNG files are drawn from it. `icon-maskable-512.png` and
  `apple-touch-icon.png` have no rounded corners and no transparency, because the phone cuts out its
  own shape and iOS shows black where it is transparent. After a change to the drawing, make all four
  again. Its colour is fixed and does not follow the accent. It is flamingo, a shade deeper than in
  Latte, because white is not clear enough on that one. The manifest has it too, as `background_color`.
- `src/install.test.ts` checks the manifest, the sizes of the icons and the head of `index.html`.

### For the production server (1.5)

- **`/manifest.webmanifest` needs the type `application/manifest+json`.** In nginx, use `default_type`
  in a `location` of its own. A `types` block there would replace the whole list. With the wrong
  type and `nosniff` a browser may refuse the manifest, and then the app cannot be installed.
- **Everything outside `/assets/` keeps its name when it changes**, so `index.html`, `theme-init.js`,
  the manifest and the icons must be checked again each time. Use `expires -1` and not `add_header
Cache-Control`, because an `add_header` in a `location` drops the security headers that it would
  inherit. Files in `/assets/` have a hash in their name and can be cached for good.
- **The Content-Security-Policy can be `default-src 'self'`** with `style-src 'self' 'unsafe-inline'`
  for the toasts. The build was tried with exactly that.
- **Leave `Cache-Control` on `/api/` alone.** The backend sends `no-store`, so that no household data
  stays in the cache of a browser.
- **No rule for `/sw.js`**, which isachore has and this application does not.
- **Installing needs HTTPS.**
