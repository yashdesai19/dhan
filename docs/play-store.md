# Google Play submission: DHAN

Everything Play Console asks for, ready to paste. Answers match what the code does today; if
the app starts collecting something new (analytics, crash reports, push), update Data safety.

## App details
- **App name:** DHAN
- **Package:** com.hybent.dhan
- **Category:** Finance
- **Contact email:** (your support email: the same one as in public/legal/*.html)
- **Privacy policy:** https://dhan-web.onrender.com/legal/privacy.html
- **Account deletion URL:** https://dhan-web.onrender.com/legal/delete-account.html

## Store listing
**Short description (max 80):**
> Track spending, budgets, goals and shared expenses — all in rupees, all in one place.

**Full description:**
> DHAN helps you see where your money stands, every day.
>
> • Every account in one view: bank, cash, cards and wallets, with your total balance
> • Log expenses, income and transfers in seconds
> • Monthly budgets by category, with a clear view of what's left
> • Savings goals: add money and watch your progress
> • Split expenses with friends and flatmates: equal, exact, percent or shares, then settle up
> • Recurring payments and subscriptions, so nothing surprises you
> • Reports and net worth: spending by category, month over month, assets and liabilities
> • Business books to keep business and personal money apart
> • Clients: what you billed each one, what they paid and what is still pending
> • Export to PDF or Excel
> • App lock with fingerprint or face unlock, and hide balances with one tap
>
> DHAN never asks for your bank passwords or UPI PIN, doesn't read your SMS and shows no ads.
> Your data is yours: delete your account and everything in it at any time, right in the app.

**Graphics needed:** app icon 512×512 PNG, feature graphic 1024×500, at least 2 phone
screenshots (1080×1920 or similar).

## App content
- **Ads:** No
- **App access:** All functionality needs a login. Give reviewers a test account
  (email + password) with some sample data in it.
- **Content rating:** questionnaire → Finance/utility, no violence, no user-generated public
  content, no gambling. Expect "Everyone"/"3+".
- **Target audience:** 18 and over.
- **Financial features declaration:** none of: personal loans, banking, payments, crypto,
  trading. DHAN only records what the user types in ("money management / budgeting").
- **Government app / news app / health:** No.

## Data safety
Encrypted in transit: **Yes**. Users can request deletion: **Yes** (in app + URL above).
Data shared with third parties: **No** (hosting providers acting for us don't count as sharing).

| Data type | Collected | Purpose | Optional? |
|---|---|---|---|
| Personal info → Name | Yes | App functionality, Account management | Required |
| Personal info → Email address | Yes | App functionality, Account management | Required |
| Financial info → Other financial info (balances, transactions, budgets, client bills) | Yes | App functionality | Required |
| App activity → Other user-generated content (DHAN AI questions, client names) | Yes | App functionality | Optional |

Not collected: location, contacts, SMS, photos, files, device IDs, crash logs, analytics,
purchase history, payment info, health, audio. Biometric unlock is handled by Android; DHAN
never receives biometric data.

## Releasing
1. Build: `eas build -p android --profile play` (app bundle, `.aab`).
2. First upload by hand in Play Console (Internal testing → Create release), and turn on
   Play App Signing. Later: `eas submit -p android --profile play` once a Google service
   account key is set up.
3. Personal developer accounts created after Nov 2023: closed testing with 12+ testers for
   14 days before production access.
4. Over-the-air fixes for Play installs: `DHAN_STORE=play eas update --channel play`.
