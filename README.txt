The Oracle: setup notes

FOLDERS
- site: the app itself (index.html, config.js, supabase.js, icon, manifest).
- netlify: an optional server part for Oracle Picks, used only when sign-in is NOT set up.

SIGN-IN (optional, all doable on an iPhone in Safari)
1. Go to supabase.com, sign up free and create a project. Pick any name and save the database password it gives you somewhere private.
2. In the project, open Authentication, then Sign In / Providers, then Email. Turn OFF "Confirm email" and save.
   (Supabase's free email service only sends to your own team, so visitors couldn't confirm.)
3. Open Project Settings, then API Keys. Copy the Project URL and the publishable key (it may be labeled anon). Never use the secret or service_role key.
4. Put those two values into site/config.js:
   window.LP_CONFIG = { url: "your Project URL", key: "your publishable key" };
   These two values are public by design: every visitor's browser sees them.
5. Open the site, scroll to the bottom, open "Sign-in setup (owner)", tap Copy setup SQL.
   In Supabase, open SQL Editor, paste, tap Run.
6. In the app, under Account, tap Create account with your email and a password.
7. Back in "Sign-in setup (owner)", tap Copy owner line, paste it in Supabase SQL Editor and tap Run. Reload the app. You're now the owner and can approve people under Account.

Free plan notes: 2 active projects, 50,000 monthly active users, 500 MB database. A free project pauses after a week with no use; you can restore it from the Supabase dashboard.
