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
  and selects are 40 pixels high, to be easy to touch. `sonner` has a fixed light theme until 1.4
  adds the theme.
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
