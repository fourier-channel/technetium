// Fourier's lines for each MAS sign-in page, keyed by the page's template
// (pages/<key>.html in synapse-deploy). SEEDED from synapse-deploy
// mas/templates/components/fourier_lines.html at 22c708f, which its
// tools/mas-fourier-lines.py generates from the Sign-In Map's store; that
// tool's --tc is to write this file too (asked of desk-synapse-deploy), after
// which it is generated like fourierIntro.ts. Do not edit the copy here:
// change it on the map. checks/door.check.ts compares this file with the MAS
// copy when the synapse-deploy checkout is beside this one.
export const FOURIER_LINES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  "404": [
    "Hmm, that page isn't here, but it definitely should be.",
    "Please report this!",
  ],
  "account/deactivated": [
    "This account has been deleted.",
    "If that wasn't expected, the server admins are the people to talk to. They can tell you what happened, which I can't.",
  ],
  "account/locked": [
    "This account has been locked.",
    "I don't get a vote on account decisions, since judgment calls deserve people, so please contact the server admins if you think it's a mistake.",
  ],
  "account/logged_out": [
    "This session has ended, maybe from another device or after a security check.",
    "Sign out here, then sign back in and you're good as new.",
  ],
  "compat_login_policy_violation": [
    "Your app is using an older way of signing in, or your account has reached its device limit.",
    "Try updating the app, or sign out on a device you don't use anymore. An admin can help if it keeps happening.",
  ],
  "consent": [
    "Almost there!",
    "Technetium is our chat app, and it's asking to use your 41chan account.",
    "If you just signed in from Technetium, hit Continue and I'll hand you right back.",
  ],
  "device_consent": [
    "A device wants to join your account.",
    "If it's yours and you just started this, go ahead. If you don't recognise it, hit Cancel.",
    "Cancel is always the safe choice.",
  ],
  "device_link": [
    "Linking a new device? Enter the code shown on your other screen.",
    "Only do this for a device you're holding right now.",
    "If someone sent you a code to type in here, that's a scam.",
  ],
  "error": [
    "Something went wrong, somewhere.",
    "Unfortunately, this software ships with a single error path that tells us nothing about what caused it, or what the error even was.",
    "You could try what you were doing again, or contact an admin if you're still stuck.",
  ],
  "index": [
    "Hi, I'm Fourier, 41chan's resident signal-processing spirit!",
    "Matrix can be a bit confusing, but don't worry, I'm here to help.",
    "New here?  Click \"Create Account\" below and I'll walk you through it.",
  ],
  "login": [
    "Welcome back! Enter your username and your password, and you're through.",
    "Locked out? Login help, just below, sends a request an admin reviews by hand.",
    "New here? 41chan is invite-only, so you'll need the registration token from whoever invited you. Once you have it, the link at the bottom gets you started.",
  ],
  "policy_violation": [
    "The server's rules turned this request down.",
    "It's usually about the app or the kind of sign-in, not something you did.",
    "Signing out and back in often fixes it. If not, tell an admin what you were trying to do.",
  ],
  "reauth": [
    "Quick security check!",
    "Before sensitive changes, we ask for your password again to make sure it's really you.",
    "This page is the only place it goes: never in a chat, and never to me.",
  ],
  "recovery/disabled": [
    "Password recovery by email isn't a thing here, since we don't keep your email.",
    "Use the Login help link on the sign-in page instead: an admin reviews your request by hand and helps you get back in.",
    "They'll never need your password, so don't send it.",
  ],
  "register/index": [
    "Let's make you an account!",
    "41chan is invite-only, so keep the registration token from whoever invited you handy. You'll need it right after your password.",
    "Pick a username carefully: it becomes your permanent address on the server.",
    "You'll get to set a friendlier display name in a moment.",
  ],
  "register/password": [
    "Pick a long password; a few random words beats a short jumble.",
    "41chan is invite-only, so the next step asks for the registration token from whoever invited you.",
    "We don't take your email, so there's no reset link. If you're ever locked out, the Login help link on the sign-in page sends a request an admin reviews by hand.",
    "Keep it in a password manager, and remember: I'll never ask for it.",
  ],
  "register/steps/display_name": [
    "Last thing to pick for your account!",
    "Your display name is what everyone sees in chat, and unlike your username, you can change it whenever you like.",
    "Signal found. Welcome to 41chan!",
  ],
  "register/steps/registration_token": [
    "This step needs a registration token.",
    "Whoever invited you should have one, so paste it in exactly as they gave it.",
    "If it says the token's invalid or used up, ask them for a fresh one.",
  ],
  "sso": [
    "One more tap!",
    "This confirms you want Technetium signed in with your 41chan account.",
    "If you started this from Technetium, hit Continue and you're home.",
  ],
  "upstream_oauth2/do_register": [
    "You're signing up with an outside account.",
    "Check the username you'll get here, since it's permanent, then hit Create Account and you're in!",
  ],
  "upstream_oauth2/link_mismatch": [
    "That outside account is already linked to a different 41chan account, so I can't attach it here.",
    "Try signing in with it directly, which takes you to the account it belongs to.",
    "Still stuck? The admins can sort it out.",
  ],
  "upstream_oauth2/suggest_link": [
    "Looks like you already have a matching 41chan account.",
    "Linking lets you sign in either way from now on.",
    "Only link it if that existing account is yours.",
  ],
})
