# Raccordement Supabase du site OVR

Le portail professionnel utilise Supabase Auth et Postgres. Les autorisations sont appliquées par les règles RLS de la base ; cacher un bouton dans le navigateur ne constitue pas la protection. Le navigateur reçoit seulement l’URL du projet et la clé publique `anon` / `publishable`. **Ne jamais mettre une clé `service_role` dans Netlify, le site ou un fichier commité.**

## 1. Vérifier et réutiliser le projet existant

Le projet `ovr-professionnels` existe déjà et doit être réutilisé. Avant d’appliquer la migration, vérifiez dans **Table Editor** et **Authentication → Users** qu’il ne contient pas déjà des tables ou des utilisateurs OVR à préserver. Le nom du projet seul ne permet pas de connaître son schéma. N’exécutez pas la migration avant d’avoir vérifié les noms de tables et les données existantes.

Relevez l’URL du projet (Settings → API Keys; format `https://<project-ref>.supabase.co`) ainsi que la clé **Publishable** de cette page. La Publishable Key est conçue pour l’application web et ne donne pas les privilèges de la clé **Secret**. Ne révélez ni n’utilisez les clés de la section Secret keys.

## 2. Créer les tables et protections

Dans le projet, ouvrez **SQL Editor → New query**, copiez le contenu de `supabase/migrations/202611250001_ovr_professional_portal.sql`, puis exécutez-le une seule fois. Cette migration crée les profils, les rôles, les entreprises, les demandes, les politiques RLS et les fonctions limitées de mise à jour.

## 3. Configurer le site Netlify

Dans le site Netlify, ouvrez **Site configuration → Environment variables** et ajoutez :

- `SUPABASE_URL` : URL du projet Supabase.
- `SUPABASE_PUBLISHABLE_KEY` : clé publique **Publishable** du projet.

Puis lancez un nouveau déploiement. `netlify.toml` construit le dossier `dist/` et y génère `assets/supabase-config.runtime.js` à partir de ces variables. Cette configuration est publique par conception ; aucune clé de serveur ne doit y être ajoutée.

Pour travailler en local, renseignez les valeurs publiques nécessaires dans `.env`, puis lancez `node scripts/build-site.mjs` et servez `dist/` avec un serveur HTTP. Le script charge seulement les variables publiques autorisées depuis `.env` ; les variables déjà fournies par l'environnement (comme Netlify) gardent la priorité. `.env` reste ignoré par Git.

## 4. Configurer les URL de connexion et l’e-mail

Dans **Authentication → URL Configuration** :

- définissez **Site URL** sur votre domaine publié (ou l’URL Netlify actuelle jusqu’à l’installation du domaine final) ;
- ajoutez aux **Redirect URLs** l’URL du site, `https://votre-domaine/*`, `https://votre-site.netlify.app/*`, et l’URL locale de développement telle que `http://localhost:8888/*`.

Activez la confirmation d’e-mail dans les réglages Auth. Le formulaire crée le profil et le rôle professionnel dès l’inscription ; l’utilisateur confirme son e-mail puis peut se connecter même si son entreprise attend encore la validation OVR. Configurez un SMTP personnalisé avant d’ouvrir largement les inscriptions, car les courriels de test intégrés ont des limites d’envoi.

## 5. Activer Google

1. Dans Google Cloud Console, créez un identifiant OAuth de type application Web.
2. Copiez l’URL de rappel affichée dans **Supabase → Authentication → Sign In / Providers → Google** (format `https://<project-ref>.supabase.co/auth/v1/callback`) dans les URI de redirection autorisées Google.
3. Renseignez l’identifiant client et le secret client dans le fournisseur Google de Supabase et activez-le.
4. Gardez l’URL de callback Google dans Supabase ; ajoutez les URL du site OVR comme redirections autorisées dans les réglages URL de Supabase.

Les secrets OAuth restent dans le tableau de bord Supabase, jamais dans le dépôt.

## 6. Autoriser le compte administrateur initial

Exécutez les migrations dans l’ordre indiqué à la section 9. Créez ensuite un compte OVR contrôlé par l’équipe et confirmez son e-mail. Dans **SQL Editor**, remplacez l’adresse ci-dessous par celle de ce compte puis exécutez ce bloc une seule fois. Il refuse de continuer si l’adresse n’identifie pas un compte confirmé.

```sql
do $$
declare target_admin uuid;
begin
  select id into target_admin
  from auth.users
  where lower(email) = lower('ADMIN@VOTRE-DOMAINE.FR')
    and email_confirmed_at is not null;

  if target_admin is null then
    raise exception 'Aucun compte confirmé trouvé pour cette adresse.';
  end if;

  insert into public.user_roles (user_id, role)
  values (target_admin, 'admin')
  on conflict (user_id) do update set role = excluded.role;

  insert into public.admin_permissions (user_id, permission, granted_by)
  values
    (target_admin, 'manage_customers', target_admin),
    (target_admin, 'manage_professionals', target_admin),
    (target_admin, 'manage_admins', target_admin),
    (target_admin, 'view_notifications', target_admin)
  on conflict (user_id, permission) do nothing;
end $$;
```

Cette attribution initiale est faite dans SQL Editor, jamais depuis le navigateur. Les comptes non administrateurs ne peuvent ni s’attribuer le rôle `admin`, ni modifier les rôles ou les statuts administratifs. Conservez le compte initial sous le contrôle de l’équipe OVR.

## 7. Notifications de validation par e-mail

La modification de statut est immédiatement écrite en base. Pour envoyer aussi le message de validation, déployez la fonction `supabase/functions/notify-business-status` avec la [CLI Supabase](https://supabase.com/docs/guides/cli) :

```sh
supabase login
supabase link --project-ref VOTRE_PROJECT_REF
supabase secrets set RESEND_API_KEY=VOTRE_CLE_RESEND RESEND_FROM_EMAIL="OVR <contact@onvousramene.fr>"
supabase functions deploy notify-business-status
```

Vérifiez d’abord le domaine expéditeur dans Resend. La fonction utilise le jeton de l’administrateur connecté et les règles RLS ; elle n’utilise pas la clé `service_role`. Après validation, l’administration signale si l’envoi a réussi ou échoué. En cas d’échec du fournisseur, le statut reste enregistré et l’administrateur peut renvoyer la notification après avoir corrigé la configuration.

## 8. Parcours et contrôles

- Inscription e-mail : confirmez le courriel, connectez-vous, complétez le profil et créez l’entreprise. Son statut initial est `pending`.
- Google : la première connexion crée le profil ; complétez ensuite les informations entreprise dans l’espace professionnel.
- Une entreprise `pending`, `rejected` ou `suspended` peut ouvrir son espace, modifier son profil et consulter les demandes existantes. Les champs et l’envoi de nouvelles demandes restent verrouillés.
- Une entreprise `approved` peut soumettre une demande événementielle ou une pré-réservation. Celle-ci est enregistrée comme demande transmise, jamais comme réservation confirmée.
- L’administrateur peut valider les comptes et suivre les demandes depuis `/administration.html`. Les changements sont relus depuis Supabase dans les deux espaces.

La fonctionnalité ne sera réellement activée qu’après application de la migration, configuration des variables Netlify et déploiement ; Google et les e-mails nécessitent également leurs identifiants externes. La vérification en ligne doit être faite sur le projet Supabase créé par OVR.

## 9. Comptes particuliers, entreprises et administration (migration additive)

Exécutez dans Supabase SQL Editor, dans cet ordre :

1. `supabase/migrations/202611250001_ovr_professional_portal.sql`
2. `supabase/migrations/202612050001_ovr_account_system.sql`
3. `supabase/migrations/202612060001_ovr_signup_notifications.sql`

Vérifiez le schéma existant et faites une sauvegarde dans `ovr-professionnels` avant l’exécution. La deuxième migration ajoute le rôle `customer`, le SIRET, les consentements, les notifications admin et les abonnements push. La troisième ajoute un déclencheur d’inscription immédiat et évite le doublon de notification lors de la finalisation du compte. Aucune ne modifie Stripe, Geoapify ou le système de réservation public.

Le choix particulier/professionnel est obligatoire avant les formulaires (`/choix-compte.html`). Un rôle public est attribué au compte connecté par la fonction SQL `complete_ovr_registration`; un utilisateur ne peut pas s'attribuer le rôle `admin`. Les comptes professionnels commencent en attente de validation. Les rôles administrateur restent définis par les fonctions SQL et les outils de confiance.

Le build local lit les variables publiques définies dans `.env`. Leur présence ne confirme ni l’application des migrations ni la configuration Auth du projet distant. Contrôlez le schéma et les politiques RLS dans Supabase avant d’ouvrir les inscriptions ou de publier.

## 10. Fournisseurs Google et Apple

Dans **Authentication → Sign In / Providers**, activez Google et Apple et renseignez les identifiants OAuth côté Supabase. Dans Apple Developer, créez le Service ID, vérifiez le domaine et l'URL de callback Supabase affichée dans le fournisseur Apple. Ajoutez les URLs de retour de chaque page d'espace dans **Authentication → URL Configuration**. Les clés des fournisseurs demeurent dans Supabase. Sans ces opérations, les boutons affichent l'erreur réelle renvoyée par Supabase et aucune connexion simulée n'est présentée.

## 11. E-mail d'inscription et notifications push

La fonction `supabase/functions/notify-account-registration` est appelée par un webhook serveur. Son réglage `verify_jwt = false` dans `supabase/config.toml` est nécessaire pour ce mode d'appel : elle doit alors vérifier l'en-tête secret `x-ovr-webhook-secret`. Utilisez un secret aléatoire long, différent de tous les autres secrets.

Dans **Supabase → Edge Functions → Secrets**, définissez les secrets requis `RESEND_API_KEY`, `RESEND_FROM_EMAIL` (expéditeur vérifié dans Resend) et `OVR_REGISTRATION_WEBHOOK_SECRET`. Pour les notifications push, ajoutez également `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` et `VAPID_SUBJECT`. Supabase fournit à l'Edge Function `SUPABASE_URL` et `SUPABASE_SERVICE_ROLE_KEY` automatiquement : ne les redéfinissez pas et ne les copiez jamais dans le frontend ou Git.

Après avoir installé la CLI Supabase et vous être connecté avec un compte autorisé, déployez la fonction sur le projet existant :

```sh
supabase link --project-ref <PROJECT_REF>
supabase functions deploy notify-account-registration --project-ref <PROJECT_REF>
```

Dans **Database → Webhooks**, créez un webhook `INSERT` sur `public.admin_notifications`, destination la fonction Edge `notify-account-registration`, et envoyez l'en-tête `x-ovr-webhook-secret` avec la même valeur que le secret Edge. Vérifiez que le webhook vise bien l'URL de la fonction de ce projet. Dans Netlify, configurez seulement la clé publique `OVR_VAPID_PUBLIC_KEY` pour que les administrateurs puissent s'abonner aux notifications de leur navigateur.

Le navigateur demande la permission push uniquement après le clic volontaire « Activer les notifications ». Vérifiez l'envoi réel d'un e-mail et d'une notification push avec des comptes de test avant d'ouvrir l'inscription. L'enregistrement de la notification en base et le déclenchement de la fonction ne prouvent pas à eux seuls que les fournisseurs externes livrent les messages.

## 12. Plan de tests réels et d'isolation

À effectuer sur un environnement de test ou avec des comptes de test contrôlés, après configuration des fournisseurs et du webhook. Ne réalisez pas ces vérifications avec des données de vrais clients.

1. Créez deux comptes particuliers et deux comptes professionnels avec des adresses de test distinctes. Vérifiez la confirmation d'adresse, puis la connexion, la redirection vers le bon espace, l'actualisation de session et la déconnexion.
2. Avec chaque compte, relevez son propre identifiant Auth, puis tentez de lire ou modifier avec son jeton les lignes de l'autre compte dans `profiles`, `businesses`, `event_requests`, `account_consents` et `web_push_subscriptions`. Les requêtes d'écriture/read hors périmètre doivent être refusées ou ne retourner aucune ligne.
3. Vérifiez qu'un professionnel en attente ne peut pas accéder aux fonctions d'administration ni soumettre les actions réservées à un compte approuvé. Vérifiez qu'un particulier et un professionnel ne peuvent pas lire les notifications ou permissions d'administration.
4. Appelez directement `/administration.html` et chaque RPC d'administration depuis un compte non administrateur : accès et modifications doivent être refusés côté base. Avec l'administrateur autorisé, vérifiez seulement les permissions explicitement accordées.
5. Vérifiez l'arrivée d'un courriel réel à `contact@onvousramene.fr` et la création d'une seule notification par inscription. Testez les notifications push uniquement après autorisation volontaire dans le navigateur.
6. Vérifiez la réinitialisation du mot de passe et chaque fournisseur OAuth uniquement après leur activation dans Supabase. Un fournisseur désactivé doit afficher une erreur, sans session ni redirection de succès.

Le script de diagnostic en lecture seule se trouve dans `supabase/diagnostics/account_security_audit.sql`. Il inspecte le schéma et les permissions, mais seul un test avec des jetons de comptes distincts valide l'isolation effective.

## 13. État de la première phase

Les interfaces et les migrations sont préparées localement. Les réservations, paiements, historique, factures, Premium et fidélité ne sont pas reliés aux tables métier dans le schéma actuel : l'interface indique leur état préparatoire au lieu d'inventer des données. Les providers OAuth, l'e-mail transactionnel, le webhook, les notifications push et les politiques SQL ne sont pas confirmés actifs tant qu'ils n'ont pas été configurés et validés sur le projet Supabase réel.
