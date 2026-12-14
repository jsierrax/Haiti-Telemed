// Google sends the patient back here after the sign-in the page opened (src/prod/backup/googleDrive.ts),
// with the access token in the URL's fragment. This hands the fragment to the page over a
// BroadcastChannel (same origin only), removes it from the address bar and the history, and
// closes the window.
(() => {
  const params = new URLSearchParams(location.hash.slice(1));
  history.replaceState(null, "", location.pathname);
  if (params.has("state")) {
    const channel = new BroadcastChannel("telesphoros-google-oauth");
    channel.postMessage({
      state: params.get("state"),
      accessToken: params.get("access_token"),
      expiresIn: params.get("expires_in"),
      scope: params.get("scope"),
      error: params.get("error"),
    });
    channel.close();
  }
  window.close();
  // Some browsers keep a window open that a script didn't open itself.
  const note = document.getElementById("note");
  if (note) note.textContent = "You can close this window. / Vous pouvez fermer cette fenêtre.";
})();
