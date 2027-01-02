# Frontend

Only what the code does not show at a glance. How to write a page, a form or a text is in the
[guidelines](../../guidelines.md#frontend).

- **The language belongs to the user** and is also remembered in the browser, for the login page.
- **`RequireAdmin` only hides pages.** The backend checks the rights on every request.
- **Buttons, inputs and selects are 50 pixels high**, to be easy to touch. Focus is one rule for everything
  in `src/index.css`, and a hover never changes a colour that carries text.
- **The page of a household shows its settings to the owner alone**, by the `role` in
  the answer. When that is out of date the backend refuses, and the page says so.
- **The locations are behind a row on the page of their household**, above the people, because they are set up
  once and belong to that household. They have no row on "More", which would have to guess which household is meant.
- **The page of a product shows what is in the house**, and its settings are behind the pencil. People look at
  the stock every day, and at the settings once.
- **A page that is done goes back with `useGoBack`.** That uses the back of the browser for somebody who came from
  the page before it, so that one is not in the history twice. It
  does nothing once the page is gone, because a step back is always from where somebody is by then.
- **A list with a search goes back to where somebody was** in it, with `usePagedSearch`. Every other page starts at its
  top, which `useStartAtTop` does. See [pantry.md](pantry.md#coming-back).
- **What depends on today loads again with `useOnReturn`**, because an app on a phone stays open for days. It never
  replaces what somebody typed. A list about dates uses `useKeepFresh`, which also does it while the page
  [stays open](expiring.md#while-it-is-open). The [shopping list](shopping.md#on-the-screen) does it more often.
- **A field for a date belongs in a form with a submit button.** A date that is half typed has an empty value, and only
  the browser knows the difference with no date. Without the submit, it would be saved as none.
- **The login page sends people back to where they were, with the part after the `#`.** An invitation
  link needs it, because its token is there. During a single sign-on, `src/lib/sso.ts` keeps it in
  `sessionStorage`.
- **Why a single sign-on was refused** comes as a code in the address of the login page. The codes are
  in `src/lib/sso.ts`, and a code it does not know gets a general text.

## The shell

- **Three tabs, and a page behind the last.** `Tabs` is a bar at the bottom of a phone and a column
  on a screen of 768 pixels and wider. Only what people use every day gets a tab. Profile, households,
  users and signing out are on the page "More".
- **Part 3 can add Add between List and More.** Four tabs of this width do not fit on a phone of 360 pixels, so measure it.
  Scanning belongs behind Add. Do not add a tab before its page exists.
- **The search field of the pantry is at the top and stays there while scrolling**, because the keyboard of a phone covers
  the bottom. The filter and "Add" are right above the tabs, within reach of the thumb.
- **`--tabs-height` and `--tabs-width`** are what the tabs take away from the page, with the safe area
  of a phone with a notch included. The page is padded with them, and `scroll-padding-bottom` keeps
  what has the focus from ending up behind the bar.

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
  stylesheet. It reads only hex colours, `var()` and `color-mix()` in srgb.
- **An accent can be red or peach.** So an error has an icon, and a destructive button is an outline
  while the main button is filled.
- **Save the profile with `saveProfile`** from `useAuth`, never with a request of your own. It sends one
  change after the other, shows a theme at once, puts it back after an error, and ignores an answer that
  comes after signing out.

## Installing

- **No service worker.** Browsers install an app from their menu without one, and Chrome reports no
  problem. Chrome may not offer it by itself. A worker would only add an offline page, with the risk of
  keeping household data on the device. Should one come after all, it must never cache `/api/`.
- **The icon is `public/favicon.svg`**, and the PNG files are drawn from it. `icon-maskable-512.png` and
  `apple-touch-icon.png` have no rounded corners and no transparency, because the phone cuts out its
  own shape and iOS shows black where it is transparent. After a change to the drawing, make all four
  again. Its colour is fixed and does not follow the accent. It is flamingo, a shade deeper than in
  Latte, because white is not clear enough on that one. The manifest has it too, as `background_color`.
- `src/install.test.ts` checks the manifest, the sizes of the icons and the head of `index.html`.
- **Installing needs HTTPS.**
- How the files are served is in [deployment.md](deployment.md#the-web-server).
