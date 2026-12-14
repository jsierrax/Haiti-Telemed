/*
  English and French. Until you pick one with the switch, the page follows the browser's language
  (French if the browser prefers French, otherwise English). Your pick is saved in this browser,
  like the light / night mode, and sets <html lang> so screen readers read the page in the right
  language. A small script in index.html applies it before the page is drawn. The pick itself is
  kept in lib/lang.ts, shared with the production page.

  The page's own text is below. The steps' reports come from the demo backend already translated:
  the page asks for them in its current language.
*/
import { useSyncExternalStore } from "react";
import { currentLang, type Lang, subscribeLang } from "./lang";

export { currentLang, type Lang, setLang, subscribeLang } from "./lang";

const en = {
  "brand.second": "data protection demo",
  "nav.label": "Pages",
  "nav.demo": "Guided demo",
  "nav.admin": "Administrator",
  "nav.clinic": "Clinic",
  "nav.patient": "Patient",
  "nav.researcher": "Researcher",
  "nav.public": "Public view",
  "home.lede":
    "Each party in the demo has its own page: choose who you are. The guided demo runs every step in order on one page, with synthetic visits.",
  "home.chooser": "Choose a page",
  "home.demo": "Every step in order, for a presentation.",
  "home.admin": "HRDF: register clinics and open studies.",
  "home.clinic": "Nurse, triage and doctor: enter a visit. Only a salted commitment goes on-chain.",
  "home.patient": "Show your card, see your visits, give or withdraw consent, answer a researcher.",
  "home.researcher": "FIU: ask whether patients qualify, and read answers you can check yourself.",
  "home.public": "Everything anyone can read on the ledger, and what it doesn't contain.",
  "notfound.title": "Page not found",
  "notfound.text": "There is no page at this address.",
  "notfound.home": "Back to the home page",
  "page.building": "This page is being built.",
  "clinic.lede":
    "Enter a visit, in the order of the consultation: the nurse, triage, labs, the doctor. The full record stays with the clinic, encrypted; only a salted commitment goes on-chain.",
  "clinic.which": "Clinic",
  "clinic.name.hospital": "Aquin Community Hospital",
  "clinic.name.satellite": "Satellite clinic 1",
  "clinic.id": "Clinic ID:",
  "clinic.registered": "registered on the ledger.",
  "clinic.notRegistered":
    "not registered yet: the administrator must register it before it can record visits.",
  "clinic.setUpFirst": "The demo isn't set up yet. Set it up first:",
  "clinic.showId": "Show the full clinic ID",
  "clinic.qrLabel": "QR code of the clinic ID",
  "clinic.giveId":
    "Give this ID to the administrator to be registered. It doesn't reveal the clinic's secret.",
  "clinic.newVisit": "New visit",
  "clinic.review": "Check the visit before recording it",
  "clinic.syntheticOnly": "enter made-up values only, never a real patient's.",
  "clinic.example": "Fill with an example visit",
  "clinic.group.patient": "1. Patient (nurse)",
  "clinic.group.triage": "2. Triage",
  "clinic.group.labs": "3. Labs",
  "clinic.group.doctor": "4. Doctor",
  "clinic.pseudonymHint":
    "The patient shows their card: its pseudonym doesn't reveal their name. In the field it would be scanned.",
  "clinic.pseudonym": "Patient's pseudonym",
  "clinic.useCard": "Demo: use the card of",
  "clinic.card.patient1": "Patient SYN-0001",
  "clinic.card.patient2": "Patient SYN-0002",
  "clinic.localId": "Clinic's patient ID",
  "clinic.age": "Age",
  "clinic.sex": "Sex",
  "clinic.sex.F": "Female",
  "clinic.sex.M": "Male",
  "clinic.language": "Language of the visit",
  "clinic.language.ht": "Haitian Creole",
  "clinic.language.fr": "French",
  "clinic.visitDate": "Visit date",
  "clinic.ecg": "ECG (notes)",
  "clinic.otoscope": "Otoscope (notes)",
  "clinic.fix": "{count} fields to correct.",
  "clinic.fix.one": "{count} field to correct.",
  "clinic.toReview": "Check the visit",
  "clinic.warnings": "Values to check",
  "warn.unusual":
    "{field} is unusual (usually {min} to {max} {unit}): please check it. You can still record it.",
  "warn.diastolic": "The diastolic pressure isn't below the systolic: please check it.",
  "clinic.public.strong": "What becomes public:",
  "clinic.public.text":
    "one salted commitment, hiding the clinic, the patient and every value. Nothing else. The full record stays here, encrypted.",
  "clinic.back": "Correct",
  "clinic.record": "Record the visit",
  "clinic.recorded": "Visit recorded",
  "clinic.another": "Enter another visit",
  "clinic.visits": "This clinic's visits",
  "clinic.noVisits": "No visit recorded by this clinic yet.",
  "clinic.patient": "Patient",
  "clinic.commitment": "Commitment",
  "clinic.onLedger": "On the ledger",
  "clinic.yes": "yes",
  "clinic.no": "no",
  "field.systolic": "Systolic pressure",
  "field.diastolic": "Diastolic pressure",
  "problem.required": "Required.",
  "problem.notANumber": "Enter a number, for example 36.6 or 36,6.",
  "problem.tooManyDecimals": "Too many decimals: at most {decimals}.",
  "problem.outOfRange": "Must be between {min} and {max}.",
  "problem.tooLong": "Too long.",
  "problem.invalid": "Not valid.",
  "problem.future": "Can't be in the future.",
  "patient.lede":
    "You keep control: show your card at the clinic, see your visits, give or withdraw consent for each study, and answer a researcher's request.",
  "patient.who": "Who are you?",
  "patient.card": "My card",
  "patient.cardText":
    "Show this at the clinic. It doesn't reveal your name: it's a pseudonym that only your device can make, and each clinic sees a different one, so clinics can't link your records.",
  "patient.cardFor": "For which clinic?",
  "patient.qrLabel": "QR code of your pseudonym",
  "patient.pseudonym": "Your pseudonym",
  "patient.copy": "Copy",
  "patient.copied": "Copied.",
  "patient.visits": "My visits",
  "patient.noVisits": "No visit yet. The clinic gives you a copy of each visit it records.",
  "patient.visitOn": "{date}, {clinic}",
  "patient.consents": "My consents",
  "patient.rule": "for patients with glucose ≥ {threshold} mg/dL",
  "patient.given": "You agreed to take part.",
  "patient.notGiven": "You haven't agreed.",
  "patient.giveText":
    "If you agree, a pseudonym that only works for this study becomes public. Not your name, not your visits.",
  "patient.withdrawText":
    "You can withdraw at any time. New requests will then be refused; answers you already gave stay.",
  "patient.give": "I agree",
  "patient.withdraw": "I withdraw",
  "patient.answer": "Answer a researcher",
  "patient.answerText": "The researcher gives you a request code. Paste it here.",
  "patient.code": "Request code",
  "patient.badCode": "This isn't a request code. It starts with tsr1.",
  "patient.asks": "This request is about:",
  "patient.shared.strong": "What the researcher learns:",
  "patient.shared.text": "only yes or no. Not your glucose value, not your visit, not your name.",
  "patient.needConsent":
    "You haven't agreed to this study: your answer will be refused. Agree first in My consents, or don't answer.",
  "patient.whichVisit": "Which visit should your answer use?",
  "patient.answerButton": "Answer",
  "patient.result": "Result",
  "researcher.lede":
    "Ask whether patients qualify for a study, and read answers you can check yourself on the ledger. You never see a patient's identity or values.",
  "researcher.studies": "Studies",
  "researcher.consents":
    "Active consents on the ledger, for all studies together: {count}. The ledger can't tell which study each one is for: that's part of the privacy design.",
  "researcher.new": "New request",
  "researcher.newText":
    "Choose a study, then give the code to the patient: by QR code, or as text. Only a hash of it ever goes on-chain.",
  "researcher.create": "Create a request",
  "researcher.code": "Request code",
  "researcher.qrLabel": "QR code of the request",
  "researcher.handOver": "Give this code to the patient. Their device answers with a proof.",
  "researcher.requests": "Requests and answers",
  "researcher.noRequests": "No request yet.",
  "researcher.when": "Created",
  "researcher.study": "Study",
  "researcher.key": "Request key",
  "researcher.answer": "Answer",
  "researcher.participant": "Participant",
  "researcher.waiting": "waiting",
  "researcher.yes": "yes",
  "researcher.no": "no",
  "researcher.otherStudy": "answered for another study",
  "researcher.waitingNote":
    "Waiting means no answer has reached the ledger: either the patient hasn't answered, or their device refused. You can't tell which.",
  "researcher.totals": "Totals per study",
  "researcher.totalsLine": "{yes} yes, {no} no, {waiting} waiting, {people} distinct participants",
  "researcher.notLearned.strong": "What you don't learn:",
  "researcher.notLearned.text":
    "the patient's name, their glucose value or any other value, their record, or which clinic recorded their visit.",
  "admin.lede":
    "HRDF registers the clinics that may record visits, and opens the studies patients can consent to.",
  "admin.setup": "Set up the demo",
  "admin.setupText":
    "Deploys the contract, registers the two demo clinics and opens the FIU diabetes study. On a devnet it takes about 2 minutes.",
  "admin.clinics": "Clinics",
  "admin.clinicsText":
    "Your register: each clinic's name stays here. The ledger only holds its ID and can't list them.",
  "admin.name": "Name",
  "admin.clinicId": "Clinic ID",
  "admin.onLedger": "On the ledger",
  "admin.registerClinic": "Register a clinic",
  "admin.clinicIdHint": "The clinic shows you its ID on its own page, for example as a QR code.",
  "admin.publicClinic.strong": "What becomes public:",
  "admin.publicClinic.text": "the clinic's ID, a hash of its secret. Not its name.",
  "admin.register": "Register",
  "admin.studies": "Studies",
  "admin.openStudy": "Open a study",
  "admin.studyName": "Study name",
  "admin.studyNameHint": "At most 32 characters: the name is the study's ID on the ledger.",
  "admin.threshold": "Eligible if glucose ≥ (mg/dL)",
  "admin.publicStudy.strong": "What becomes public:",
  "admin.publicStudy.text":
    "the study's name and its rule. Researchers and patients need to know what a yes means.",
  "admin.open": "Open the study",
  "problem.duplicate": "Already registered.",

  title: "Prove it, without showing it.",
  lede: "A clinic in Aquin records a visit. A researcher at FIU needs to know one thing: does this patient qualify for the diabetes study, and have they agreed? With Midnight the researcher gets a yes or no it can check for itself, without an account at the clinic, and without ever seeing who the patient is or what the record says.",
  "notice.strong": "Synthetic data only:",
  "notice.text": "generated for the demo, never a real patient.",
  "notice.network": "Network:",
  "notice.real": "(real zero-knowledge proofs)",
  "notice.simulated": "(local simulation, no proofs)",
  "notice.contract": "contract",
  "status.backend": "Backend: {message}",

  "demo.heading": "The demo",
  "demo.patient": "Synthetic patient",
  "demo.glucose": "glucose {value}",
  "demo.study": "The study:",
  "demo.rule": "eligible if glucose ≥ {threshold} mg/dL.",
  "step.setup": "0. Set up",
  "step.visit": "1. Clinic records the visit",
  "step.consent": "2. Patient consents",
  "step.ask": "3. Researcher asks",
  "step.withdraw": "4. Patient withdraws consent",
  "blocked.done": "Done",
  "blocked.setUpFirst": "Set up first",
  "blocked.recorded": "Recorded",
  "blocked.recordFirst": "Record the visit first",
  "running.real": "Generating the proof and waiting for the block…",
  "running.simulated": "Running…",
  "log.latest": "Latest step",
  "log.all": "Every step so far",
  "log.allCount": "Every step so far ({count})",
  "log.refused": "Refused",
  "log.publicLedger": "Public ledger",

  "view.heading": "What an attacker sees",
  "view.lede": "Everything on the public ledger, next to what the researcher and the clinic know.",
  "view.setUpFirst": "Set up the demo first.",
  "view.public.title": "Anyone reading the public ledger",
  "view.public.lede": "The contract's full public state: {bytes} bytes. All of it:",
  "view.public.admin": "Administrator",
  "view.public.adminHash": "a hash of a secret",
  "view.public.clinics": "Clinics",
  "view.public.clinicsText": "{count} registered. Which one recorded a visit is hidden.",
  "view.public.clinicsText.one": "{count} registered. Which one recorded a visit is hidden.",
  "view.public.visits": "Visits",
  "view.public.visitsText": "{count} salted commitments, each hiding clinic, patient and record",
  "view.public.visitsText.one": "{count} salted commitment, hiding clinic, patient and record",
  "view.public.study": "Study",
  "view.public.studyText": '"{name}": glucose ≥ {threshold} mg/dL',
  "view.public.consents": "Consents",
  "view.public.noConsents": "none active",
  "view.public.pseudonym": "pseudonym {id}",
  "view.public.answers": "Answers",
  "view.public.noAnswers": "none yet",
  "view.public.yes": "YES",
  "view.public.no": "NO",
  "view.public.notIn":
    "Not in it: names, IDs, glucose or any other value, which clinic, any secret or salt.",
  "view.public.raw": "Raw state",
  "view.researcher.title": "The FIU researcher",
  "view.researcher.for": "For {patient}:",
  "view.researcher.none": "No request yet.",
  "view.researcher.yes": "Yes, eligible",
  "view.researcher.no": "No, not eligible",
  "view.researcher.refused":
    "No answer arrived. Shown for the demo only: the patient's device refused ({reason}). The researcher can't see this.",
  "view.researcher.request": "request {key}",
  "view.researcher.foot":
    "One yes or no per request, checked by the network. No account at the clinic, no trust in anyone's server, nothing else about the patient.",
  "view.clinic.title": "The clinic",
  "view.clinic.titleNamed": "The clinic: {name}",
  "view.clinic.record": "Full record of {id}, decrypted with the clinic's key:",
  "view.clinic.noVisit": "No visit recorded for this patient yet.",
  "view.clinic.disk": "On disk: {bytes} encrypted bytes,",
  "field.heartRate": "Heart rate",
  "field.oxygen": "Oxygen (SpO2)",
  "field.respiratoryRate": "Breathing",
  "field.bloodPressure": "Blood pressure",
  "field.temperature": "Temperature",
  "field.bmi": "BMI",
  "field.glucose": "Glucose",
  "field.hematocrit": "Hematocrit",
  "field.hemoglobin": "Hemoglobin",
  "field.hdl": "HDL",
  "field.ldl": "LDL",
  "field.creatinine": "Creatinine",
  "unit.perMinute": "/min",
  "view.tamper.title": "Can the record be changed afterwards?",
  "view.tamper.real": "Real record, glucose {value}:",
  "view.tamper.matches": "matches a commitment on the ledger",
  "view.tamper.notFound": "not found",
  "view.tamper.changed": "Changed to glucose {value}:",
  "view.tamper.unexpected": "matches (unexpected)",
  "view.tamper.nothing": "matches nothing on the ledger, so no proof can use it",

  footer:
    "Haiti Telemedicine × Midnight. Synthetic data only. See doc/DATA_FLOW.md for how it works and its limits.",
} as const;

export type Key = keyof typeof en;

/** French: every key of the English dictionary, checked by the type. */
const fr: Record<Key, string> = {
  "brand.second": "démonstration de protection des données",
  "nav.label": "Pages",
  "nav.demo": "Démonstration guidée",
  "nav.admin": "Administration",
  "nav.clinic": "Clinique",
  "nav.patient": "Patient",
  "nav.researcher": "Recherche",
  "nav.public": "Vue publique",
  "home.lede":
    "Chaque partie de la démonstration a sa propre page : choisissez qui vous êtes. La démonstration guidée enchaîne toutes les étapes sur une seule page, avec des consultations synthétiques.",
  "home.chooser": "Choisir une page",
  "home.demo": "Toutes les étapes dans l'ordre, pour une présentation.",
  "home.admin": "HRDF : enregistrer les cliniques et ouvrir des études.",
  "home.clinic":
    "Infirmerie, triage et médecin : saisir une consultation. Seul un engagement salé est inscrit sur la chaîne.",
  "home.patient":
    "Montrer sa carte, voir ses consultations, donner ou retirer son consentement, répondre à une équipe de recherche.",
  "home.researcher":
    "FIU : demander si des patients remplissent les critères, et lire des réponses vérifiables soi-même.",
  "home.public": "Tout ce que chacun peut lire dans le registre, et ce qu'il ne contient pas.",
  "notfound.title": "Page introuvable",
  "notfound.text": "Il n'y a aucune page à cette adresse.",
  "notfound.home": "Retour à l'accueil",
  "page.building": "Cette page est en cours de construction.",
  "clinic.lede":
    "Saisir une consultation, dans l'ordre de la prise en charge : l'infirmerie, le triage, les analyses, le médecin. Le dossier complet reste à la clinique, chiffré ; seul un engagement salé est inscrit sur la chaîne.",
  "clinic.which": "Clinique",
  "clinic.name.hospital": "Hôpital communautaire d'Aquin",
  "clinic.name.satellite": "Clinique satellite 1",
  "clinic.id": "Identifiant de la clinique :",
  "clinic.registered": "enregistrée dans le registre.",
  "clinic.notRegistered":
    "pas encore enregistrée : l'administration doit l'enregistrer avant qu'elle puisse enregistrer des consultations.",
  "clinic.setUpFirst": "La démonstration n'est pas encore mise en place. Commencez par :",
  "clinic.showId": "Afficher l'identifiant complet de la clinique",
  "clinic.qrLabel": "Code QR de l'identifiant de la clinique",
  "clinic.giveId":
    "Remettez cet identifiant à l'administration pour être enregistrée. Il ne révèle pas le secret de la clinique.",
  "clinic.newVisit": "Nouvelle consultation",
  "clinic.review": "Vérifier la consultation avant de l'enregistrer",
  "clinic.syntheticOnly":
    "saisissez uniquement des valeurs inventées, jamais celles d'un vrai patient.",
  "clinic.example": "Remplir avec une consultation d'exemple",
  "clinic.group.patient": "1. Patient (infirmerie)",
  "clinic.group.triage": "2. Triage",
  "clinic.group.labs": "3. Analyses",
  "clinic.group.doctor": "4. Médecin",
  "clinic.pseudonymHint":
    "Le patient présente sa carte : son pseudonyme ne révèle pas son nom. Sur le terrain, il serait scanné.",
  "clinic.pseudonym": "Pseudonyme du patient",
  "clinic.useCard": "Démonstration : utiliser la carte de",
  "clinic.card.patient1": "Patient SYN-0001",
  "clinic.card.patient2": "Patient SYN-0002",
  "clinic.localId": "Identifiant du patient à la clinique",
  "clinic.age": "Âge",
  "clinic.sex": "Sexe",
  "clinic.sex.F": "Féminin",
  "clinic.sex.M": "Masculin",
  "clinic.language": "Langue de la consultation",
  "clinic.language.ht": "Créole haïtien",
  "clinic.language.fr": "Français",
  "clinic.visitDate": "Date de la consultation",
  "clinic.ecg": "ECG (notes)",
  "clinic.otoscope": "Otoscope (notes)",
  "clinic.fix": "{count} champs à corriger.",
  "clinic.fix.one": "{count} champ à corriger.",
  "clinic.toReview": "Vérifier la consultation",
  "clinic.warnings": "Valeurs à vérifier",
  "warn.unusual":
    "{field} est inhabituel (habituellement de {min} à {max} {unit}) : vérifiez-le. Vous pouvez quand même l'enregistrer.",
  "warn.diastolic": "La pression diastolique n'est pas inférieure à la systolique : vérifiez-la.",
  "clinic.public.strong": "Ce qui devient public :",
  "clinic.public.text":
    "un engagement salé, qui cache la clinique, le patient et chaque valeur. Rien d'autre. Le dossier complet reste ici, chiffré.",
  "clinic.back": "Corriger",
  "clinic.record": "Enregistrer la consultation",
  "clinic.recorded": "Consultation enregistrée",
  "clinic.another": "Saisir une autre consultation",
  "clinic.visits": "Consultations de cette clinique",
  "clinic.noVisits": "Aucune consultation enregistrée par cette clinique pour l'instant.",
  "clinic.patient": "Patient",
  "clinic.commitment": "Engagement",
  "clinic.onLedger": "Dans le registre",
  "clinic.yes": "oui",
  "clinic.no": "non",
  "field.systolic": "Pression systolique",
  "field.diastolic": "Pression diastolique",
  "problem.required": "Obligatoire.",
  "problem.notANumber": "Saisissez un nombre, par exemple 36,6 ou 36.6.",
  "problem.tooManyDecimals": "Trop de décimales : au plus {decimals}.",
  "problem.outOfRange": "Doit être entre {min} et {max}.",
  "problem.tooLong": "Trop long.",
  "problem.invalid": "Non valide.",
  "problem.future": "Ne peut pas être dans le futur.",
  "patient.lede":
    "Vous gardez le contrôle : montrez votre carte à la clinique, voyez vos consultations, donnez ou retirez votre consentement pour chaque étude, et répondez à une demande de recherche.",
  "patient.who": "Qui êtes-vous ?",
  "patient.card": "Ma carte",
  "patient.cardText":
    "Montrez-la à la clinique. Elle ne révèle pas votre nom : c'est un pseudonyme que seul votre appareil peut créer, et chaque clinique en voit un différent, donc les cliniques ne peuvent pas relier vos dossiers.",
  "patient.cardFor": "Pour quelle clinique ?",
  "patient.qrLabel": "Code QR de votre pseudonyme",
  "patient.pseudonym": "Votre pseudonyme",
  "patient.copy": "Copier",
  "patient.copied": "Copié.",
  "patient.visits": "Mes consultations",
  "patient.noVisits":
    "Aucune consultation pour l'instant. La clinique vous remet une copie de chaque consultation qu'elle enregistre.",
  "patient.visitOn": "{date}, {clinic}",
  "patient.consents": "Mes consentements",
  "patient.rule": "pour les patients dont la glycémie est ≥ {threshold} mg/dL",
  "patient.given": "Vous avez accepté de participer.",
  "patient.notGiven": "Vous n'avez pas accepté.",
  "patient.giveText":
    "Si vous acceptez, un pseudonyme valable uniquement pour cette étude devient public. Ni votre nom, ni vos consultations.",
  "patient.withdrawText":
    "Vous pouvez vous retirer à tout moment. Les nouvelles demandes seront alors refusées ; les réponses déjà données restent.",
  "patient.give": "J'accepte",
  "patient.withdraw": "Je me retire",
  "patient.answer": "Répondre à une équipe de recherche",
  "patient.answerText": "L'équipe de recherche vous remet un code de demande. Collez-le ici.",
  "patient.code": "Code de demande",
  "patient.badCode": "Ce n'est pas un code de demande. Il commence par tsr1.",
  "patient.asks": "Cette demande concerne :",
  "patient.shared.strong": "Ce que l'équipe de recherche apprend :",
  "patient.shared.text":
    "seulement oui ou non. Ni votre glycémie, ni votre consultation, ni votre nom.",
  "patient.needConsent":
    "Vous n'avez pas accepté cette étude : votre réponse sera refusée. Acceptez d'abord dans Mes consentements, ou ne répondez pas.",
  "patient.whichVisit": "Quelle consultation votre réponse doit-elle utiliser ?",
  "patient.answerButton": "Répondre",
  "patient.result": "Résultat",
  "researcher.lede":
    "Demandez si des patients remplissent les critères d'une étude, et lisez des réponses vérifiables vous-même dans le registre. Vous ne voyez jamais l'identité ni les valeurs d'un patient.",
  "researcher.studies": "Études",
  "researcher.consents":
    "Consentements actifs dans le registre, toutes études confondues : {count}. Le registre ne permet pas de savoir à quelle étude chacun se rapporte : cela fait partie de la protection de la vie privée.",
  "researcher.new": "Nouvelle demande",
  "researcher.newText":
    "Choisissez une étude, puis remettez le code au patient : par code QR, ou en texte. Seul un hachage de ce code est inscrit sur la chaîne.",
  "researcher.create": "Créer une demande",
  "researcher.code": "Code de demande",
  "researcher.qrLabel": "Code QR de la demande",
  "researcher.handOver": "Remettez ce code au patient. Son appareil répond avec une preuve.",
  "researcher.requests": "Demandes et réponses",
  "researcher.noRequests": "Aucune demande pour l'instant.",
  "researcher.when": "Créée",
  "researcher.study": "Étude",
  "researcher.key": "Clé de la demande",
  "researcher.answer": "Réponse",
  "researcher.participant": "Personne participante",
  "researcher.waiting": "en attente",
  "researcher.yes": "oui",
  "researcher.no": "non",
  "researcher.otherStudy": "réponse pour une autre étude",
  "researcher.waitingNote":
    "En attente signifie qu'aucune réponse n'a atteint le registre : soit le patient n'a pas répondu, soit son appareil a refusé. Vous ne pouvez pas savoir lequel.",
  "researcher.totals": "Totaux par étude",
  "researcher.totalsLine":
    "{yes} oui, {no} non, {waiting} en attente, {people} personnes participantes distinctes",
  "researcher.notLearned.strong": "Ce que vous n'apprenez pas :",
  "researcher.notLearned.text":
    "le nom du patient, sa glycémie ou toute autre valeur, son dossier, ni la clinique qui a enregistré sa consultation.",
  "admin.lede":
    "HRDF enregistre les cliniques autorisées à enregistrer des consultations, et ouvre les études auxquelles les patients peuvent consentir.",
  "admin.setup": "Mettre en place la démonstration",
  "admin.setupText":
    "Déploie le contrat, enregistre les deux cliniques de la démonstration et ouvre l'étude sur le diabète de la FIU. Sur un devnet, cela prend environ 2 minutes.",
  "admin.clinics": "Cliniques",
  "admin.clinicsText":
    "Votre registre : le nom de chaque clinique reste ici. Le registre public ne contient que son identifiant et ne peut pas les lister.",
  "admin.name": "Nom",
  "admin.clinicId": "Identifiant de la clinique",
  "admin.onLedger": "Dans le registre",
  "admin.registerClinic": "Enregistrer une clinique",
  "admin.clinicIdHint":
    "La clinique vous montre son identifiant sur sa propre page, par exemple sous forme de code QR.",
  "admin.publicClinic.strong": "Ce qui devient public :",
  "admin.publicClinic.text": "l'identifiant de la clinique, un hachage de son secret. Pas son nom.",
  "admin.register": "Enregistrer",
  "admin.studies": "Études",
  "admin.openStudy": "Ouvrir une étude",
  "admin.studyName": "Nom de l'étude",
  "admin.studyNameHint":
    "32 caractères au plus : le nom sert d'identifiant à l'étude dans le registre.",
  "admin.threshold": "Admissible si la glycémie est ≥ (mg/dL)",
  "admin.publicStudy.strong": "Ce qui devient public :",
  "admin.publicStudy.text":
    "le nom de l'étude et sa règle. Les équipes de recherche et les patients doivent savoir ce que signifie un oui.",
  "admin.open": "Ouvrir l'étude",
  "problem.duplicate": "Déjà enregistrée.",

  title: "Le prouver, sans le montrer.",
  lede: "Une clinique d'Aquin enregistre une consultation. Une équipe de recherche de la FIU a besoin de savoir une seule chose : ce patient remplit-il les critères de l'étude sur le diabète, et a-t-il donné son accord ? Avec Midnight, l'équipe de recherche obtient un oui ou un non qu'elle peut vérifier elle-même, sans compte à la clinique, et sans jamais voir qui est le patient ni ce que dit son dossier.",
  "notice.strong": "Données synthétiques uniquement :",
  "notice.text": "générées pour la démonstration, jamais un patient réel.",
  "notice.network": "Réseau :",
  "notice.real": "(vraies preuves à divulgation nulle de connaissance)",
  "notice.simulated": "(simulation locale, sans preuves)",
  "notice.contract": "contrat",
  "status.backend": "Serveur : {message}",

  "demo.heading": "La démonstration",
  "demo.patient": "Patient synthétique",
  "demo.glucose": "glycémie {value}",
  "demo.study": "L'étude :",
  "demo.rule": "admissible si la glycémie est ≥ {threshold} mg/dL.",
  "step.setup": "0. Mise en place",
  "step.visit": "1. La clinique enregistre la consultation",
  "step.consent": "2. Le patient donne son consentement",
  "step.ask": "3. L'équipe de recherche pose la question",
  "step.withdraw": "4. Le patient retire son consentement",
  "blocked.done": "Fait",
  "blocked.setUpFirst": "Faire d'abord la mise en place",
  "blocked.recorded": "Enregistrée",
  "blocked.recordFirst": "Enregistrer d'abord la consultation",
  "running.real": "Génération de la preuve et attente du bloc…",
  "running.simulated": "En cours…",
  "log.latest": "Dernière étape",
  "log.all": "Toutes les étapes",
  "log.allCount": "Toutes les étapes ({count})",
  "log.refused": "Refusé",
  "log.publicLedger": "Registre public",

  "view.heading": "Ce que voit un attaquant",
  "view.lede":
    "Tout ce que contient le registre public, à côté de ce que savent l'équipe de recherche et la clinique.",
  "view.setUpFirst": "Faites d'abord la mise en place.",
  "view.public.title": "Ce que tout le monde peut lire dans le registre public",
  "view.public.lede": "L'état public complet du contrat : {bytes} octets. Le voici en entier :",
  "view.public.admin": "Administration",
  "view.public.adminHash": "un hachage d'un secret",
  "view.public.clinics": "Cliniques",
  "view.public.clinicsText":
    "{count} enregistrées. Celle qui a enregistré une consultation reste cachée.",
  "view.public.clinicsText.one":
    "{count} enregistrée. Celle qui a enregistré une consultation reste cachée.",
  "view.public.visits": "Consultations",
  "view.public.visitsText":
    "{count} engagements salés, qui cachent chacun la clinique, le patient et le dossier",
  "view.public.visitsText.one":
    "{count} engagement salé, qui cache la clinique, le patient et le dossier",
  "view.public.study": "Étude",
  "view.public.studyText": "« {name} » : glycémie ≥ {threshold} mg/dL",
  "view.public.consents": "Consentements",
  "view.public.noConsents": "aucun actif",
  "view.public.pseudonym": "pseudonyme {id}",
  "view.public.answers": "Réponses",
  "view.public.noAnswers": "aucune pour l'instant",
  "view.public.yes": "OUI",
  "view.public.no": "NON",
  "view.public.notIn":
    "Absents : noms, identifiants, glycémie ou toute autre valeur, la clinique, tout secret ou sel.",
  "view.public.raw": "État brut",
  "view.researcher.title": "L'équipe de recherche de la FIU",
  "view.researcher.for": "Pour {patient} :",
  "view.researcher.none": "Aucune demande pour l'instant.",
  "view.researcher.yes": "Oui, admissible",
  "view.researcher.no": "Non, non admissible",
  "view.researcher.refused":
    "Aucune réponse n'est arrivée. Affiché pour la démonstration seulement : l'appareil du patient a refusé ({reason}). L'équipe de recherche ne peut pas le voir.",
  "view.researcher.request": "demande {key}",
  "view.researcher.foot":
    "Un oui ou un non par demande, vérifié par le réseau. Sans compte à la clinique, sans faire confiance au serveur de quiconque, rien d'autre sur le patient.",
  "view.clinic.title": "La clinique",
  "view.clinic.titleNamed": "La clinique : {name}",
  "view.clinic.record": "Dossier complet de {id}, déchiffré avec la clé de la clinique :",
  "view.clinic.noVisit": "Aucune consultation enregistrée pour ce patient pour l'instant.",
  "view.clinic.disk": "Sur le disque : {bytes} octets chiffrés,",
  "field.heartRate": "Fréquence cardiaque",
  "field.oxygen": "Oxygène (SpO2)",
  "field.respiratoryRate": "Respiration",
  "field.bloodPressure": "Tension artérielle",
  "field.temperature": "Température",
  "field.bmi": "IMC",
  "field.glucose": "Glycémie",
  "field.hematocrit": "Hématocrite",
  "field.hemoglobin": "Hémoglobine",
  "field.hdl": "HDL",
  "field.ldl": "LDL",
  "field.creatinine": "Créatinine",
  "unit.perMinute": "/min",
  "view.tamper.title": "Peut-on modifier le dossier après coup ?",
  "view.tamper.real": "Dossier réel, glycémie {value} :",
  "view.tamper.matches": "correspond à un engagement dans le registre",
  "view.tamper.notFound": "introuvable",
  "view.tamper.changed": "Glycémie modifiée à {value} :",
  "view.tamper.unexpected": "correspond (inattendu)",
  "view.tamper.nothing": "ne correspond à rien dans le registre, aucune preuve ne peut l'utiliser",

  footer:
    "Télémédecine Haïti × Midnight. Données synthétiques uniquement. Voir doc/DATA_FLOW.md pour le fonctionnement et les limites.",
};

const dictionaries: Record<Lang, Record<Key, string>> = { en, fr };

/** Every key, for tests. */
export const KEYS = Object.keys(en) as Key[];

/** `text` with its first letter capitalized: a name written for use inside a sentence, as a title. */
export const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** A number the reader's way: "36.1" in English, "36,1" in French. */
export const formatNumber = (value: number, lang: Lang) =>
  new Intl.NumberFormat(lang, { maximumFractionDigits: 2, useGrouping: false }).format(value);

/** The text for `key` in `lang`, with {values} filled in (numbers formatted the reader's way). */
export function translate(lang: Lang, key: Key, values?: Record<string, string | number>): string {
  return dictionaries[lang][key].replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = values?.[name];
    if (value === undefined) return match;
    return typeof value === "number" ? formatNumber(value, lang) : value;
  });
}

/** Keys with a singular form, `<key>.one`, used when the count is 1. */
type Countable = { [K in Key]: K extends `${infer Base}.one` ? Base : never }[Key];

/** The text for `key` with `count`, in its singular form when the count is 1. */
export function translateCount(
  lang: Lang,
  key: Countable,
  count: number,
  values?: Record<string, string | number>,
): string {
  const form = (count === 1 ? `${key}.one` : key) as Key;
  return translate(lang, form, { ...values, count });
}

/** The current language and a translation function bound to it; re-renders when it changes. */
export function useT() {
  const lang = useSyncExternalStore(subscribeLang, currentLang);
  const t = (key: Key, values?: Record<string, string | number>) => translate(lang, key, values);
  const tc = (key: Countable, count: number) => translateCount(lang, key, count);
  return { lang, t, tc };
}
