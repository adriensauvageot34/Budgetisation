# Google Agenda dans Budgetisation

## Configurer un essai réel

1. Dans un projet Google Cloud, activer **Google Calendar API**. Configurer l’écran de consentement et ajouter les comptes de test si l’application est en mode test. Créer un client OAuth de type **Application Web**. Un client Android séparé est inutile puisque le serveur Budgetisation effectue l’échange OAuth dans le navigateur. [Configuration OAuth Google](https://developers.google.com/identity/protocols/oauth2/web-server)
2. Autoriser `https://budgetisation-tan.vercel.app/api/agenda/google-callback` comme URI de redirection si ce domaine héberge l’essai. Pour un autre domaine, inscrire l’URL exacte du même chemin et utiliser ce domaine dans `GOOGLE_AGENDA_ORIGIN`.
3. Renseigner les variables serveur `GOOGLE_AGENDA_CLIENT_ID`, `GOOGLE_AGENDA_CLIENT_SECRET`, `GOOGLE_AGENDA_ORIGIN` et `GOOGLE_AGENDA_ENCRYPTION_KEY`. La clé de chiffrement doit représenter 32 octets aléatoires en hexadécimal. Par exemple, la générer avec `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` puis la stocker dans les secrets du déploiement. La même clé doit être conservée pour déchiffrer les autorisations existantes.
4. Vérifier la migration `supabase/migrations/20261212192410_phase2_google_agenda.sql` dans le projet Supabase cible avant de déployer le code web. Elle a été validée et appliquée en production le 12 décembre 2026. La table protège les lignes par `auth.uid()` et les jetons Google sont chiffrés avant stockage. L’index porte sur les mois des paiements conservés sur les cartes reportées.
5. Pour chaque utilisateur, ouvrir **Google Agenda** depuis une carte, depuis les réglages web ou depuis le menu Budget Android. Donner son consentement avec son propre compte. Sur Android, le consentement s’ouvre dans le navigateur système. Celui-ci peut demander la connexion au même compte Budgetisation que l’application. Revenir dans Budgetisation et appuyer sur **Actualiser**.
6. Choisir un calendrier d’essai en écriture et les calendriers à consulter. Pour rechercher en commun, chaque personne doit rendre son calendrier visible à l’autre compte sous la forme « libre/occupé » ou avec un niveau d’accès supérieur. Ajouter le calendrier partagé à sa liste Google Agenda et utiliser **Actualiser les calendriers** si nécessaire. [Autorisations Agenda](https://developers.google.com/workspace/calendar/api/auth) · [Disponibilités Google](https://developers.google.com/workspace/calendar/api/v3/reference/freebusy/query)

## Parcours vérifiable

- Créer une carte d’essai dans le simulateur Android ou ouvrir une carte compatible depuis le Kanban web. Chercher par plage de dates et durée, sélectionner un créneau puis l’enregistrer. L’événement contient le lien authentifié vers la carte et la carte contient le lien vers l’événement.
- Reporter la sortie de décembre à janvier. La prévision affiche les deux mois avant confirmation. Les lignes payées restent comptées dans leur mois de paiement, tandis que le reste suit la nouvelle date.
- Annuler après un acompte. Le rendez-vous est retiré du calendrier, le reste à payer est libéré et l’acompte garde sa date et la même carte.
- En cas d’interruption côté Google après l’enregistrement de la carte, ouvrir **Agenda à synchroniser** puis **Réessayer**. L’identifiant d’événement dérive de celui de la carte. La reprise lit l’événement avant d’essayer d’en créer un.
- Sur Android, partager un lien HTTPS de lieu vers **Budgetisation**. Le simulateur reprend le lien dans le brouillon. Une fois la carte enregistrée, ouvrir le choix du créneau depuis sa confirmation.

Le contrôle `node scripts/check-outing-agenda.mjs` utilise un fournisseur Agenda fictif, une table prospective en mémoire et le moteur budgétaire du dépôt. Le scénario de reprise simule une réponse perdue après création de l’événement. Il est indépendant des calendriers personnels et de toute base déployée.
