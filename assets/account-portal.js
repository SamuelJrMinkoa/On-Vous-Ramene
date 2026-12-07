(function () {
  const client = window.ovrSupabase;
  const type = document.querySelector("[data-account-type]")?.dataset.accountType;
  const notice = document.getElementById("account-notice");
  const auth = document.getElementById("account-auth");
  const dashboard = document.getElementById("account-dashboard");
  if (!notice) return;

  const say = (text, bad = false) => {
    notice.textContent = text;
    notice.classList.toggle("is-error", bad);
    notice.classList.toggle("is-success", !bad);
  };
  const formData = (form) => Object.fromEntries(new FormData(form).entries());
  const signupDetails = document.getElementById("inscription");
  const signupChosen = sessionStorage.getItem("ovr-signup-type") === "customer";
  if (location.hash === "#inscription" && !signupChosen) {
    location.replace("choix-compte.html");
    return;
  }
  if (signupDetails && location.hash === "#inscription") signupDetails.open = true;

  const oauthConsent = document.createElement("label");
  oauthConsent.className = "consent-row oauth-consent";
  oauthConsent.innerHTML = '<input type="checkbox"><span>Pour créer un nouveau compte, j’accepte les <a href="mentions-legales.html">CGU</a> et la politique de confidentialité.</span>';
  document.querySelector(".social-login").after(oauthConsent);

  function personName(metadata) {
    const first = metadata.first_name || metadata.given_name || "";
    const last = metadata.last_name || metadata.family_name || "";
    if (first || last) return { first_name: first, last_name: last };
    const full = String(metadata.full_name || metadata.name || "").trim().split(/\s+/);
    return { first_name: full.shift() || "", last_name: full.join(" ") };
  }

  async function completeCustomer(user, acceptedByOAuth) {
    const metadata = user.user_metadata || {};
    const names = personName(metadata);
    const { error } = await client.rpc("complete_ovr_registration", {
      account_type: "customer",
      account_data: {
        ...names,
        phone: metadata.phone || "",
        terms_accepted: metadata.terms_accepted === true || acceptedByOAuth,
        privacy_accepted: metadata.privacy_accepted === true || acceptedByOAuth,
      },
    });
    if (error) throw error;
  }

  async function roleFor(user) {
    let { data: role, error } = await client
      .from("user_roles")
      .select("role")
      .eq("user_id", user.id)
      .maybeSingle();
    if (error) throw error;

    const metadata = user.user_metadata || {};
    const selectedType = metadata.account_type || sessionStorage.getItem("ovr-auth-type");
    const oauthAccepted = sessionStorage.getItem("ovr-oauth-consent") === "yes";
    const canCompleteCustomer = selectedType === "customer"
      && (metadata.account_type === "customer" || oauthAccepted);
    const isLegacyCustomerRole = role?.role === "professional"
      && metadata.account_type === "customer";

    // Migration 1 assigned the professional role to every signup. The account
    // migration provides a guarded one-time correction for legacy customers.
    if (canCompleteCustomer && (!role || isLegacyCustomerRole)) {
      await completeCustomer(user, oauthAccepted);
      sessionStorage.removeItem("ovr-auth-type");
      sessionStorage.removeItem("ovr-oauth-consent");
      ({ data: role, error } = await client
        .from("user_roles")
        .select("role")
        .eq("user_id", user.id)
        .maybeSingle());
      if (error) throw error;
    }

    if (!role) throw new Error("Le type de compte n’a pas encore été finalisé. Reprenez l’inscription depuis le choix du type de compte.");
    if (role.role === "customer") {
      const { data: profile, error: profileError } = await client
        .from("profiles")
        .select("account_status")
        .eq("id", user.id)
        .single();
      if (profileError) throw profileError;
      if (profile.account_status === "suspended") throw new Error("Ce compte est suspendu. Contactez OVR pour obtenir de l’aide.");
    }
    return role.role;
  }

  let activeFinish = null;
  async function finish(session) {
    if (!session?.user) return;
    if (activeFinish?.userId === session.user.id) return activeFinish.promise;
    const promise = (async () => {
      try {
        const role = await roleFor(session.user);
        if (role === "professional") {
          location.replace("espace-professionnel.html");
          return;
        }
        if (role === "admin") {
          location.replace("administration.html");
          return;
        }
        if (role !== "customer") throw new Error("Type de compte inconnu.");
        const { data: profile, error } = await client
          .from("profiles")
          .select("first_name,last_name,phone")
          .eq("id", session.user.id)
          .single();
        if (error) throw error;
        auth.hidden = true;
        dashboard.hidden = false;
        document.getElementById("account-welcome").textContent = "Bienvenue" + (profile.first_name ? " " + profile.first_name : "");
        document.getElementById("customer-first-name").value = profile.first_name || "";
        document.getElementById("customer-last-name").value = profile.last_name || "";
        document.getElementById("customer-phone").value = profile.phone || "";
        say("Vous êtes connecté à votre espace personnel.");
      } catch (error) {
        await client.auth.signOut();
        say(error.message || "Impossible de charger votre espace personnel.", true);
      }
    })();
    activeFinish = { userId: session.user.id, promise };
    try { await promise; } finally { if (activeFinish?.promise === promise) activeFinish = null; }
  }

  if (!client) {
    auth.hidden = false;
    say(window.ovrSupabaseSetupError || "Supabase n’est pas configuré.", true);
    return;
  }

  client.auth.getSession().then(({ data, error }) => {
    if (error) say(error.message, true);
    else if (data.session) finish(data.session);
    else say("Connectez-vous ou créez votre compte personnel.");
  }).catch((error) => say(error.message, true));

  client.auth.onAuthStateChange((event, session) => {
    if (event === "PASSWORD_RECOVERY") {
      auth.hidden = false;
      dashboard.hidden = true;
      document.getElementById("account-login").hidden = true;
      document.getElementById("account-password-update").hidden = false;
    } else if (event !== "INITIAL_SESSION" && session) {
      setTimeout(() => finish(session), 0);
    }
  });

  document.getElementById("account-login").addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = formData(event.currentTarget);
    say("Connexion…");
    const { error } = await client.auth.signInWithPassword({ email: data.email, password: data.password });
    if (error) say(error.message, true);
  });

  document.getElementById("account-signup").addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = formData(event.currentTarget);
    if (data.password !== data.password_confirm) return say("Les deux mots de passe ne correspondent pas.", true);
    say("Création du compte…");
    const legal = { terms_accepted: true, privacy_accepted: true };
    const { data: result, error } = await client.auth.signUp({
      email: data.email,
      password: data.password,
      options: {
        emailRedirectTo: new URL("espace-personnel.html", location.href).href,
        data: { account_type: "customer", first_name: data.first_name, last_name: data.last_name, phone: data.phone, ...legal },
      },
    });
    if (error) return say(error.message, true);
    sessionStorage.removeItem("ovr-signup-type");
    if (result.session) {
      await finish(result.session);
    } else {
      say("Compte créé. Confirmez votre adresse depuis l’e-mail reçu, puis connectez-vous.");
    }
  });

  document.querySelectorAll("[data-provider]").forEach((button) => button.addEventListener("click", async () => {
    const provider = button.dataset.provider;
    if (!oauthConsent.querySelector("input").checked) return say("Acceptez les conditions avant de continuer avec un compte externe.", true);
    sessionStorage.setItem("ovr-auth-type", type);
    sessionStorage.setItem("ovr-oauth-consent", "yes");
    say("Redirection vers " + (provider === "google" ? "Google" : "Apple") + "…");
    const { error } = await client.auth.signInWithOAuth({
      provider,
      options: { redirectTo: new URL(type === "customer" ? "espace-personnel.html" : "espace-professionnel.html", location.href).href },
    });
    if (error) say(error.message, true);
  }));

  document.querySelector("[data-reset]").addEventListener("click", async () => {
    const email = document.querySelector("#account-login [name=email]").value.trim();
    if (!email) return say("Saisissez votre adresse e-mail avant de demander la réinitialisation.", true);
    const { error } = await client.auth.resetPasswordForEmail(email, { redirectTo: new URL("espace-personnel.html", location.href).href });
    say(error ? error.message : "Si ce compte existe, un lien de réinitialisation vient d’être envoyé.", !!error);
  });

  document.getElementById("account-password-update").addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = formData(event.currentTarget);
    if (data.password !== data.password_confirm) return say("Les deux mots de passe ne correspondent pas.", true);
    const { error } = await client.auth.updateUser({ password: data.password });
    if (error) return say(error.message, true);
    event.currentTarget.reset();
    event.currentTarget.hidden = true;
    document.getElementById("account-login").hidden = false;
    say("Mot de passe mis à jour. Vous pouvez vous connecter.");
  });

  document.querySelector("[data-signout]").addEventListener("click", async () => {
    const { error } = await client.auth.signOut();
    if (error) say(error.message, true);
    else location.reload();
  });

  document.querySelectorAll("[data-coming]").forEach((button) => button.addEventListener("click", () => {
    say("Cette rubrique sera activée lorsque les données métier correspondantes seront connectées.");
  }));

  document.querySelector("[data-save-profile]").addEventListener("click", async () => {
    const { data: userData, error: userError } = await client.auth.getUser();
    if (userError || !userData.user) return say(userError?.message || "Session expirée. Reconnectez-vous.", true);
    const { error } = await client.from("profiles").update({
      first_name: document.getElementById("customer-first-name").value.trim(),
      last_name: document.getElementById("customer-last-name").value.trim(),
      phone: document.getElementById("customer-phone").value.trim(),
    }).eq("id", userData.user.id);
    say(error ? error.message : "Profil enregistré.", !!error);
  });
})();
