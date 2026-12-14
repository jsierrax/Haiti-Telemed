/**
 * Every sentence of the demo's step reports, in English and French. Reports are built from
 * message keys and values (see `Msg`), and rendered in the reader's language: the web page asks
 * for its current language, and the command line takes `--lang`.
 *
 * Values in {braces} are filled in when rendering. A value can itself be a message, so a party's
 * name is translated wherever it appears. {name^} capitalizes the value's first letter, for a value
 * that starts a sentence.
 *
 * Each party has two forms: `party.*`, its name on its own (a label, a heading), and `ref.*`, the
 * form used inside a sentence. In French that form carries its article: "la clinique satellite 1",
 * "le patient SYN-0001".
 */

export type Lang = "en" | "fr";
export const LANGS: readonly Lang[] = ["en", "fr"];

const en = {
  // Parties
  "party.admin": "HRDF administrator",
  "party.hospital": "Aquin Community Hospital",
  "party.satellite": "Satellite clinic 1",
  "party.patient1": "Patient SYN-0001",
  "party.patient2": "Patient SYN-0002",
  "party.researcher": "FIU researcher",
  "study.name": "FIU diabetes study",
  "ref.admin": "the HRDF administrator",
  "ref.hospital": "Aquin Community Hospital",
  "ref.satellite": "Satellite clinic 1",
  "ref.patient1": "Patient SYN-0001",
  "ref.patient2": "Patient SYN-0002",
  "ref.researcher": "the FIU researcher",
  "ref.pseudonym": "the patient with pseudonym {id}",
  "party.unknownPatient": "The patient",
  notice: "SYNTHETIC DATA: generated for the demo, not a real patient.",

  // Set up
  "setup.title": "Set up: deploy, register two clinics, open the study",
  "setup.deployed": "Deployed the contract at {address} ({network}).",
  "setup.registered": "The administrator registered {clinic} by its clinic ID.",
  "setup.approved": "The administrator approved {researcher} by its researcher ID.",
  "setup.opened":
    'The administrator opened the "{study}": eligible if glucose ≥ {threshold} mg/dL.',
  "setup.already": "Already set up.",
  "setup.knows.ownSecret": "Their own secret",
  "setup.knows.clinicIds": "Both clinic IDs",
  "setup.knows.researcherId": "The researcher's ID",
  "setup.public.admin": "The administrator's ID (a hash of their secret)",
  "setup.public.clinics": "Two clinic IDs (hashes of the clinics' secrets)",
  "setup.public.study": "The study and its rule: glucose ≥ {threshold} mg/dL",
  "setup.public.researcher": "That a researcher was approved, not which one",

  // Step 1: record a visit
  "visit.title": "1. {clinic} records a visit for {patient}",
  "visit.already":
    "Already recorded: commitment {commitment}. The demo keeps one visit per patient.",
  "visit.synthetic":
    "Synthetic visit: glucose {glucose} mg/dL, blood pressure {systolic}/{diastolic}, and the other mind-map fields.",
  "visit.encrypted": "The clinic encrypted the full record and stored it off-chain as {file}.",
  "visit.proved": "The clinic proved it is a registered clinic, without revealing which one.",
  "visit.onChain": "Only the salted commitment {commitment} went on-chain.",
  "visit.handed": "The clinic handed the patient their copy of the visit and its salt.",
  "visit.entered":
    "Visit entered by the clinic: glucose {glucose} mg/dL, blood pressure {systolic}/{diastolic}, and the other fields.",
  "visit.noCopy":
    "No patient in the demo has this pseudonym, so no copy was handed over: without it, nobody can prove anything about this visit.",
  "visit.knows.clinicRecord": "The full record (decrypted with its key)",
  "visit.knows.clinicSalt": "The salt",
  "visit.knows.patientCopy": "Their copy of the record and the salt",
  "visit.knows.nothing": "Nothing",
  "visit.public.commitment":
    "A new commitment in the visits tree (it hides the clinic, the patient and the record)",
  "visit.public.when": "That some registered clinic recorded a visit, and when",

  // Steps 2 and 4: consent
  "consent.grant.title": "2. {patient} consents to the {study}",
  "consent.revoke.title": "4. {patient} withdraws consent",
  "consent.grant.action":
    "The patient's device computed their pseudonym for this study, {pseudonym}, and added it to the consents.",
  "consent.revoke.action":
    "The patient's device proved it holds the secret behind {pseudonym} and removed it from the consents.",
  "consent.knows.patient": "Their secret and their pseudonym for this study",
  "consent.knows.grant": "One more participant has consented",
  "consent.knows.revoke": "One participant withdrew",
  "consent.public.grant":
    "A pseudonym joined the study's consents (it can't be linked to the patient or to other studies)",
  "consent.public.revoke": "A pseudonym left the study's consents",

  // Step 3: eligibility
  "eligibility.title": "3. {researcher^} asks whether {patient} qualifies",
  "eligibility.request":
    "The approved researcher opened a request on-chain and sent the patient its random secret; only its key, {key}, is public.",
  "eligibility.proved":
    "The patient's device proved: active consent, a visit recorded by a registered clinic that matches their copy, and the glucose comparison.",
  "eligibility.read": "The researcher read the answer from the ledger: {answer}.",
  "eligibility.yes": "YES, eligible",
  "eligibility.no": "NO, not eligible",
  "eligibility.knows.answer": "The answer: {answer}",
  "eligibility.eligible": "eligible",
  "eligibility.notEligible": "not eligible",
  "eligibility.knows.pseudonym": "The participant's pseudonym {pseudonym}",
  "eligibility.knows.notThe":
    "Not the glucose value, not the record, not the clinic, not who the patient is",
  "eligibility.knows.patient": "Everything about their own visit, as before",
  "eligibility.knows.refused": "No answer: the request is refused",
  "eligibility.public": "The request key, the study, the participant's pseudonym and yes or no",

  // Refusals: the contract's reasons
  "refused.action": "Refused by the contract: {reason}.",
  "refused.public": "Nothing: a refused proof never reaches the ledger",
  "reason.not the administrator": "not the administrator",
  "reason.study already exists": "study already exists",
  "reason.not a registered clinic": "not a registered clinic",
  "reason.no active consent for this study": "no active consent for this study",
  "admin.clinic.title": "The administrator registers a clinic",
  "admin.clinic.action": "The administrator registered {name} by its clinic ID, {id}.",
  "admin.knows.name": "The clinic's name, kept in its own register",
  "admin.public.clinic": "The clinic's ID (a hash of the clinic's secret). Not its name.",
  "admin.study.title": "The administrator opens a study",
  "reason.consent already given": "consent already given",
  "reason.clinic already registered": "clinic already registered",
  "reason.the threshold must be above 0": "the threshold must be above 0",
  "reason.the record does not match a recorded visit": "the record does not match a recorded visit",
  "reason.request already answered": "request already answered",
  "reason.answers for this study must use the same visit":
    "answers for this study must use the same visit",
  "reason.no such study": "no such study",
  "reason.no visit on this device": "no visit on this device",
  "reason.not an approved researcher": "not an approved researcher",
  "reason.researcher already approved": "researcher already approved",
  "reason.request already opened": "request already opened",
  "reason.no request from an approved researcher": "no request from an approved researcher",

  // The terminal's "what an attacker sees" view
  "view.public.heading": "ANYONE READING THE PUBLIC LEDGER",
  "view.public.network": "Network {network}, contract {contract}",
  "view.public.size": "Full public state: {bytes} bytes. Everything in it:",
  "view.public.admin": "Administrator ID     {id}…  (a hash of a secret)",
  "view.public.clinics": "Registered clinics   {count}  (which one recorded a visit is hidden)",
  "view.public.visits":
    "Visit commitments    {count}  (salted: they hide clinic, patient and record)",
  "view.public.study": 'Study                "{name}", eligible if glucose ≥ {threshold} mg/dL',
  "view.public.consents": "Active consents      {count}",
  "view.public.pseudonym": "pseudonym {id}…",
  "view.public.answers": "Answers              {count}",
  "view.public.answer": "request {key}…  pseudonym {pseudonym}…  {answer}",
  "view.public.notIn":
    "Not in it: names, IDs, glucose or any other value, the clinic of a visit, any secret or salt.",
  "view.yes": "YES",
  "view.no": "NO",
  "view.researcher.heading": "THE FIU RESEARCHER",
  "view.researcher.none": "No request yet.",
  "view.researcher.answer": 'Request {key}…: answer "{answer}"',
  "view.researcher.refused": "Request {key}…: no answer ({reason})",
  "view.researcher.learned1":
    "Learned one yes/no per answered request, checked by the network: no account at the clinic,",
  "view.researcher.learned2": "no trust in anyone's server, and nothing else about the patient.",
  "view.clinic.heading": "THE CLINIC: {name}",
  "view.clinic.noVisit": "no visit yet",
  "view.clinic.record": "Full record of {id} (decrypted with the clinic's key):",
  "view.clinic.triage":
    "Triage  HR {hr}, SpO2 {spo2}%, RR {rr}, BP {systolic}/{diastolic}, {temperature} °C, BMI {bmi}",
  "view.clinic.labs":
    "Labs    glucose {glucose}, HDL {hdl}, LDL {ldl}, Hct {hct}%, Hb {hb}, creatinine {creatinine}",
  "view.clinic.disk": "On disk: {bytes} encrypted bytes, {preview}…",
  "view.tamper.heading": "CAN THE RECORD BE CHANGED AFTERWARDS?",
  "view.tamper.real": "Real record (glucose {glucose}): {result}",
  "view.tamper.matches": "matches a commitment on the ledger",
  "view.tamper.notFound": "NOT FOUND",
  "view.tamper.changed": "Changed to glucose {glucose}: {result}",
  "view.tamper.unexpected": "MATCHES (unexpected)",
  "view.tamper.nothing": "matches nothing on the ledger, so no proof can use it",
  // The command line
  "cli.whoKnows": "Who knows what:",
  "cli.publicLedger": "Public ledger:",
  "cli.refused": "REFUSED",
  "cli.pressEnter": "Press Enter for: {next}",
  "cli.contract": "Contract: {address}",
  "cli.next.setup": "set up",
  "cli.next.visit": "1. record a visit for {patient}",
  "cli.next.consent": "2. the patient consents",
  "cli.next.ask": "3. the researcher asks",
  "cli.next.withdraw": "4. the patient withdraws consent",
  "cli.next.again": "3 again: the same request now fails",
  "cli.next.view": "what an attacker sees",
} as const;

export type MessageKey = keyof typeof en;

/** French: every key of the English catalogue, checked by the type. */
const fr: Record<MessageKey, string> = {
  "party.admin": "Administration de HRDF",
  "party.hospital": "Hôpital communautaire d'Aquin",
  "party.satellite": "Clinique satellite 1",
  "party.patient1": "Patient SYN-0001",
  "party.patient2": "Patient SYN-0002",
  "party.researcher": "Équipe de recherche de la FIU",
  "study.name": "étude sur le diabète de la FIU",
  "ref.admin": "l'administration de HRDF",
  "ref.hospital": "l'Hôpital communautaire d'Aquin",
  "ref.satellite": "la clinique satellite 1",
  "ref.patient1": "le patient SYN-0001",
  "ref.patient2": "le patient SYN-0002",
  "ref.researcher": "l'équipe de recherche de la FIU",
  "ref.pseudonym": "le patient de pseudonyme {id}",
  "party.unknownPatient": "Le patient",
  notice: "DONNÉES SYNTHÉTIQUES : générées pour la démonstration, aucun patient réel.",

  "setup.title":
    "Mise en place : déploiement, enregistrement de deux cliniques, ouverture de l'étude",
  "setup.deployed": "Contrat déployé à l'adresse {address} ({network}).",
  "setup.registered": "L'administration a enregistré {clinic} par son identifiant de clinique.",
  "setup.approved": "L'administration a approuvé {researcher} par son identifiant de chercheur.",
  "setup.opened":
    "L'administration a ouvert l'{study} : admissible si la glycémie est ≥ {threshold} mg/dL.",
  "setup.already": "Déjà mis en place.",
  "setup.knows.ownSecret": "Son propre secret",
  "setup.knows.clinicIds": "Les identifiants des deux cliniques",
  "setup.knows.researcherId": "L'identifiant de l'équipe de recherche",
  "setup.public.admin": "L'identifiant de l'administration (un hachage de son secret)",
  "setup.public.clinics": "Deux identifiants de clinique (des hachages des secrets des cliniques)",
  "setup.public.study": "L'étude et sa règle : glycémie ≥ {threshold} mg/dL",
  "setup.public.researcher": "Qu'une équipe de recherche a été approuvée, pas laquelle",

  "visit.title": "1. {clinic^} enregistre une consultation pour {patient}",
  "visit.already":
    "Déjà enregistrée : engagement {commitment}. La démonstration garde une consultation par patient.",
  "visit.synthetic":
    "Consultation synthétique : glycémie {glucose} mg/dL, tension artérielle {systolic}/{diastolic}, et les autres champs de la carte mentale.",
  "visit.encrypted":
    "La clinique a chiffré le dossier complet et l'a stocké hors chaîne sous le nom {file}.",
  "visit.proved":
    "La clinique a prouvé qu'elle est une clinique enregistrée, sans révéler laquelle.",
  "visit.onChain": "Seul l'engagement salé {commitment} a été inscrit sur la chaîne.",
  "visit.handed": "La clinique a remis au patient sa copie de la consultation et son sel.",
  "visit.entered":
    "Consultation saisie par la clinique : glycémie {glucose} mg/dL, tension artérielle {systolic}/{diastolic}, et les autres champs.",
  "visit.noCopy":
    "Aucun patient de la démonstration n'a ce pseudonyme, donc aucune copie n'a été remise : sans elle, personne ne peut rien prouver sur cette consultation.",
  "visit.knows.clinicRecord": "Le dossier complet (déchiffré avec sa clé)",
  "visit.knows.clinicSalt": "Le sel",
  "visit.knows.patientCopy": "Sa copie du dossier et le sel",
  "visit.knows.nothing": "Rien",
  "visit.public.commitment":
    "Un nouvel engagement dans l'arbre des consultations (il cache la clinique, le patient et le dossier)",
  "visit.public.when": "Qu'une clinique enregistrée a enregistré une consultation, et quand",

  "consent.grant.title": "2. {patient^} consent à l'{study}",
  "consent.revoke.title": "4. {patient^} retire son consentement",
  "consent.grant.action":
    "L'appareil du patient a calculé son pseudonyme pour cette étude, {pseudonym}, et l'a ajouté aux consentements.",
  "consent.revoke.action":
    "L'appareil du patient a prouvé qu'il détient le secret derrière {pseudonym} et l'a retiré des consentements.",
  "consent.knows.patient": "Son secret et son pseudonyme pour cette étude",
  "consent.knows.grant": "Une personne de plus a donné son consentement",
  "consent.knows.revoke": "Une personne a retiré son consentement",
  "consent.public.grant":
    "Un pseudonyme a rejoint les consentements de l'étude (il ne peut être relié ni au patient ni à d'autres études)",
  "consent.public.revoke": "Un pseudonyme a quitté les consentements de l'étude",

  "eligibility.title": "3. {researcher^} demande si {patient} remplit les critères",
  "eligibility.request":
    "L'équipe de recherche approuvée a ouvert une demande sur la chaîne et envoyé au patient son secret aléatoire ; seule sa clé, {key}, est publique.",
  "eligibility.proved":
    "L'appareil du patient a prouvé : un consentement actif, une consultation enregistrée par une clinique enregistrée qui correspond à sa copie, et la comparaison de la glycémie.",
  "eligibility.read": "L'équipe de recherche a lu la réponse dans le registre : {answer}.",
  "eligibility.yes": "OUI, admissible",
  "eligibility.no": "NON, non admissible",
  "eligibility.knows.answer": "La réponse : {answer}",
  "eligibility.eligible": "admissible",
  "eligibility.notEligible": "non admissible",
  "eligibility.knows.pseudonym": "Le pseudonyme de la personne participante {pseudonym}",
  "eligibility.knows.notThe":
    "Ni la valeur de glycémie, ni le dossier, ni la clinique, ni l'identité du patient",
  "eligibility.knows.patient": "Tout ce qui concerne sa propre consultation, comme avant",
  "eligibility.knows.refused": "Aucune réponse : la demande est refusée",
  "eligibility.public":
    "La clé de la demande, l'étude, le pseudonyme de la personne participante, et oui ou non",

  "refused.action": "Refusé par le contrat : {reason}.",
  "refused.public": "Rien : une preuve refusée n'atteint jamais le registre",
  "reason.not the administrator": "ce n'est pas l'administration",
  "reason.study already exists": "l'étude existe déjà",
  "reason.not a registered clinic": "ce n'est pas une clinique enregistrée",
  "reason.no active consent for this study": "aucun consentement actif pour cette étude",
  "admin.clinic.title": "L'administration enregistre une clinique",
  "admin.clinic.action":
    "L'administration a enregistré {name} par son identifiant de clinique, {id}.",
  "admin.knows.name": "Le nom de la clinique, gardé dans son propre registre",
  "admin.public.clinic": "L'identifiant de la clinique (un hachage de son secret). Pas son nom.",
  "admin.study.title": "L'administration ouvre une étude",
  "reason.consent already given": "consentement déjà donné",
  "reason.clinic already registered": "clinique déjà enregistrée",
  "reason.the threshold must be above 0": "le seuil doit être supérieur à 0",
  "reason.the record does not match a recorded visit":
    "le dossier ne correspond à aucune consultation enregistrée",
  "reason.request already answered": "demande déjà traitée",
  "reason.answers for this study must use the same visit":
    "les réponses pour cette étude doivent utiliser la même consultation",
  "reason.no such study": "étude inconnue",
  "reason.no visit on this device": "aucune consultation sur cet appareil",
  "reason.not an approved researcher": "ce n'est pas une équipe de recherche approuvée",
  "reason.researcher already approved": "équipe de recherche déjà approuvée",
  "reason.request already opened": "demande déjà ouverte",
  "reason.no request from an approved researcher":
    "aucune demande d'une équipe de recherche approuvée",
  "view.public.heading": "CE QUE TOUT LE MONDE PEUT LIRE DANS LE REGISTRE PUBLIC",
  "view.public.network": "Réseau {network}, contrat {contract}",
  "view.public.size": "État public complet : {bytes} octets. Tout ce qu'il contient :",
  "view.public.admin": "Identifiant admin.    {id}…  (un hachage d'un secret)",
  "view.public.clinics":
    "Cliniques enregistrées {count}  (laquelle a enregistré une consultation reste cachée)",
  "view.public.visits":
    "Engagements           {count}  (salés : ils cachent la clinique, le patient et le dossier)",
  "view.public.study":
    "Étude                 « {name} », admissible si glycémie ≥ {threshold} mg/dL",
  "view.public.consents": "Consentements actifs  {count}",
  "view.public.pseudonym": "pseudonyme {id}…",
  "view.public.answers": "Réponses              {count}",
  "view.public.answer": "demande {key}…  pseudonyme {pseudonym}…  {answer}",
  "view.public.notIn":
    "Absents : noms, identifiants, glycémie ou toute autre valeur, la clinique d'une consultation, tout secret ou sel.",
  "view.yes": "OUI",
  "view.no": "NON",
  "view.researcher.heading": "L'ÉQUIPE DE RECHERCHE DE LA FIU",
  "view.researcher.none": "Aucune demande pour l'instant.",
  "view.researcher.answer": "Demande {key}… : réponse « {answer} »",
  "view.researcher.refused": "Demande {key}… : aucune réponse ({reason})",
  "view.researcher.learned1":
    "A appris un oui ou un non par demande traitée, vérifié par le réseau : sans compte à la clinique,",
  "view.researcher.learned2":
    "sans faire confiance au serveur de quiconque, et rien d'autre sur le patient.",
  "view.clinic.heading": "LA CLINIQUE : {name}",
  "view.clinic.noVisit": "aucune consultation pour l'instant",
  "view.clinic.record": "Dossier complet de {id} (déchiffré avec la clé de la clinique) :",
  "view.clinic.triage":
    "Triage  FC {hr}, SpO2 {spo2} %, FR {rr}, TA {systolic}/{diastolic}, {temperature} °C, IMC {bmi}",
  "view.clinic.labs":
    "Analyses glycémie {glucose}, HDL {hdl}, LDL {ldl}, Ht {hct} %, Hb {hb}, créatinine {creatinine}",
  "view.clinic.disk": "Sur le disque : {bytes} octets chiffrés, {preview}…",
  "view.tamper.heading": "PEUT-ON MODIFIER LE DOSSIER APRÈS COUP ?",
  "view.tamper.real": "Dossier réel (glycémie {glucose}) : {result}",
  "view.tamper.matches": "correspond à un engagement dans le registre",
  "view.tamper.notFound": "INTROUVABLE",
  "view.tamper.changed": "Glycémie modifiée à {glucose} : {result}",
  "view.tamper.unexpected": "CORRESPOND (inattendu)",
  "view.tamper.nothing": "ne correspond à rien dans le registre, aucune preuve ne peut l'utiliser",
  "cli.whoKnows": "Qui sait quoi :",
  "cli.publicLedger": "Registre public :",
  "cli.refused": "REFUSÉ",
  "cli.pressEnter": "Appuyez sur Entrée pour : {next}",
  "cli.contract": "Contrat : {address}",
  "cli.next.setup": "mise en place",
  "cli.next.visit": "1. enregistrer une consultation pour {patient}",
  "cli.next.consent": "2. le patient donne son consentement",
  "cli.next.ask": "3. l'équipe de recherche pose la question",
  "cli.next.withdraw": "4. le patient retire son consentement",
  "cli.next.again": "3 à nouveau : la même demande échoue maintenant",
  "cli.next.view": "ce que voit un attaquant",
};

const catalogues: Record<Lang, Record<MessageKey, string>> = { en, fr };

/** A message to render later, in the reader's language. */
export type Msg = { key: MessageKey; params?: Record<string, string | number | Msg> };

export const msg = (key: MessageKey, params?: Msg["params"]): Msg =>
  params ? { key, params } : { key };

export const isLang = (value: unknown): value is Lang => value === "en" || value === "fr";

/** A number in the reader's convention: "36.1" in English, "36,1" in French. Strings as they are. */
export function formatValue(value: string | number, lang: Lang): string {
  return typeof value === "number"
    ? new Intl.NumberFormat(lang, { maximumFractionDigits: 2, useGrouping: false }).format(value)
    : value;
}

/** Renders `message` in `lang`. Fails on a value missing from the template's params. */
export function render(message: Msg, lang: Lang): string {
  return catalogues[lang][message.key].replace(
    /\{(\w+)(\^?)\}/g,
    (_, name: string, capitalize: string) => {
      const value = message.params?.[name];
      if (value === undefined) throw new Error(`message ${message.key}: no value for {${name}}`);
      const text = typeof value === "object" ? render(value, lang) : formatValue(value, lang);
      return capitalize ? text.charAt(0).toUpperCase() + text.slice(1) : text;
    },
  );
}

/** Every key, for tests. */
export const MESSAGE_KEYS = Object.keys(en) as MessageKey[];

/** The template of `key` in `lang`, for tests. */
export const template = (key: MessageKey, lang: Lang) => catalogues[lang][key];
