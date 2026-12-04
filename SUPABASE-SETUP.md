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

Pour travailler en local, définissez les mêmes variables dans votre terminal avant `node scripts/build-site.mjs`, puis servez `dist/` avec un serveur HTTP. Le fichier `.env.example` est un modèle sans valeur réelle ; le script ne charge pas automatiquement `.env`.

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

1. Créez d’abord un compte normal depuis `/espace-professionnel.html` et confirmez son e-mail.
2. Dans **SQL Editor**, exécutez la requête suivante en remplaçant l’adresse par celle de l’administrateur OVR :

```sql
insert into public.user_roles (user_id, role)
select id, 'admin'
from auth.users
where lower(email) = lower('ADMIN@VOTRE-DOMAINE.FR')
on conflict (user_id) do update set role = 'admin';
```

La page privée `/administration.html` refusera les autres comptes. Les utilisateurs ne peuvent ni s’attribuer eux-mêmes un rôle administrateur, ni modifier le statut d’une entreprise. Conservez les comptes administrateurs sous contrôle de l’équipe OVR.

## 7. Notifications de validation par e-mail

La modification de statut est immédiatement écrite en base. Pour envoyer aussi le message de validation, déployez la fonction `supabase/functions/notify-business-status` avec la [CLI Supabase](https://supabase.com/docs/guides/cli) :

```sh
supabase login
supabase link --project-ref VOTRE_PROJECT_REF
supabase secrets set SUPABASE_PUBLISHABLE_KEY=VOTRE_CLE_PUBLISHABLE RESEND_API_KEY=VOTRE_CLE_RESEND RESEND_FROM_EMAIL="OVR <contact@onvousramene.fr>"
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
