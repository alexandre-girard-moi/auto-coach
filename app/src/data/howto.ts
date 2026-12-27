/**
 * Step-by-step instructions per exercise, shown in the player ("Comment faire ?")
 * and on the exercise page. `video` is a YouTube search query (no hard-coded video that could disappear).
 */
export interface HowTo {
  setup: string // position de départ
  steps: string[] // le mouvement
  mistakes?: string[] // erreurs fréquentes
  easier?: string
  harder?: string
  video: string
}

export const HOWTO: Record<string, HowTo> = {
  'warmup-general': {
    setup: 'Debout, bras le long du corps.',
    steps: [
      '20 s de grands cercles de bras vers l’avant puis vers l’arrière.',
      '20 s de haussements et rotations d’épaules.',
      '20 s à ouvrir/fermer les mains vite, puis rotations de poignets.',
      '10 squats et quelques balancements de jambes pour finir.',
    ],
    video: 'échauffement épaules escalade',
  },
  'scap-pullup': {
    setup: 'Suspendu à la barre, prise un peu plus large que les épaules, bras tendus, corps relâché.',
    steps: [
      'Sans plier les coudes, tire les épaules vers le bas (loin des oreilles) : le corps monte de quelques centimètres.',
      'Tiens 1 s en haut, omoplates serrées et basses.',
      'Redescends lentement jusqu’à être de nouveau bien suspendu.',
    ],
    mistakes: ['Plier les coudes (ce n’est pas une traction)', 'Aller trop vite'],
    video: 'scapular pull up tutorial',
  },
  'pullup-base': {
    setup: 'Barre de traction, prise en pronation largeur d’épaules. Version élastique : boucle l’élastique sur la barre et pose un pied ou un genou dedans.',
    steps: [
      'Négatives : monte en haut (saut ou chaise), menton au-dessus de la barre, puis descends en 5 s jusqu’aux bras tendus.',
      'Élastique ou strictes : départ bras tendus, épaules engagées, tire jusqu’au menton au-dessus de la barre.',
      'Redescends en contrôle, sans te laisser tomber.',
      'Arrête la série quand la technique se dégrade : jamais d’échec.',
    ],
    mistakes: ['Se laisser tomber en négative', 'Donner un coup de jambes', 'Demi-amplitude'],
    easier: 'Trop dur : « Trop dur » à la fin, l’app repasse à la version plus facile.',
    harder: 'Toutes les séries au maximum de reps : l’app passe à la version suivante, puis au lest.',
    video: 'pull up progression negatives band assisted',
  },
  'weighted-pullup': {
    setup: 'Disques à la ceinture de lest (ou sac à dos bien serré). Prise en pronation (paumes vers l’avant), largeur d’épaules.',
    steps: [
      'Départ bras tendus, épaules engagées (légèrement tirées vers le bas).',
      'Tire jusqu’à ce que le menton passe la barre, poitrine vers la barre.',
      'Redescends en contrôle (~2 s) jusqu’aux bras tendus.',
      'Arrête la série quand il te reste 1–2 reps en réserve : jamais d’échec.',
    ],
    mistakes: ['Se balancer / donner un coup de jambes', 'Demi-amplitude', 'Lest qui ballotte (chaîne courte, sangles serrées)'],
    video: 'weighted pull up technique',
  },
  'max-nohang': {
    setup:
      'Penta suspendu à la barre, debout sur la balance, deux mains. L’app te pèse en début de séance (bras relâchés) : c’est ton poids du jour.',
    steps: [
      'Place les doigts sur la prise (semi-arqué : 2e phalange à ~90°, pouce libre).',
      'Mets en charge progressivement en 1–2 s, sans à-coup, en poussant sur les jambes le moins possible.',
      'Tiens 10 s à un effort de ~8/10 (tu pourrais tenir ~3 s de plus).',
      'Lis la balance pendant l’effort : charge sur les doigts = ton poids du jour − lecture.',
      'Ne mets pas de poids accroché au Penta : le calcul suppose que tu tires sur une prise fixe, debout sur la balance.',
    ],
    mistakes: ['Arquer complètement (pouce sur l’index)', 'Charger d’un coup', 'Changer de trou d’une séance à l’autre'],
    video: 'no hang device lifting edge technique',
  },
  'campus-board': {
    setup: 'Campus board de la salle, après un échauffement complet sur blocs (doigts chauds). Tapis bien placé.',
    steps: [
      'Pars des deux mains sur la latte 1, pieds décollés, bras presque tendus.',
      'Monte une main en 3 puis l’autre en 5 (1-3-5), vite et précis. Plus tard : 1-4-7.',
      'Redescends en sautant au tapis, pas en désescaladant.',
      '5 montées, 3 min de repos entre chaque. Arrête dès que les mouvements ralentissent.',
    ],
    mistakes: ['Campus sur petites lattes', 'Bloquer bras pliés au lieu de lancer', 'Continuer fatigué'],
    easier: 'Montées 1-2-3 ou pieds sur une prise (campus assisté).',
    harder: 'Écarts plus grands (1-4-7, 1-5-9), jamais des lattes plus petites d’abord.',
    video: 'campus board 1-4-7 technique beginner',
  },
  'gym-hang': {
    setup: 'Fingerboard de la salle, après ton échauffement sur blocs faciles. Repère la réglette indiquée (ou la plus proche).',
    steps: [
      'Prends la réglette à deux mains, semi-arqué (2e phalange à ~90°), épaules engagées.',
      'Décolle les pieds doucement, sans sauter ni donner d’à-coup.',
      'Tiens 10 s à ~8/10 : tu pourrais tenir ~3 s de plus. Jamais jusqu’à l’échec.',
      'Pose les pieds et laisse la planche aux autres pendant ton repos.',
      'En fin de séance, dis si c’était facile ou dur : l’app ajuste la taille de réglette la prochaine fois.',
    ],
    mistakes: ['Sauter sur la prise', 'Aller jusqu’à l’échec', 'Changer de réglette d’une suspension à l’autre'],
    easier: 'Garde un pied posé sur une prise.',
    harder: 'Réglette plus petite la prochaine fois (pas de lest à la salle).',
    video: 'max hangs hangboard 10 seconds technique',
  },
  'finger-test': {
    setup:
      'Comme le no-hang force max : Penta suspendu à la barre, debout sur la balance, deux mains. Doigts bien échauffés (l’app fait l’échauffement avant).',
    steps: [
      'Place les doigts sur ta prise habituelle (même trou à chaque test : l’app te la rappelle).',
      'Monte en charge en 2 s, puis tire à fond pendant 6 s, sans à-coup.',
      'Regarde la lecture la plus basse de la balance pendant l’effort.',
      'Pendant le repos, entre cette lecture dans l’app : elle calcule ta force max (ton poids du jour − lecture).',
      'Deux essais par prise : l’app garde le meilleur.',
    ],
    mistakes: ['Tirer d’un coup sec', 'Changer de prise entre deux tests', 'Tester avec les doigts fatigués'],
    easier: 'Si un essai fait mal, arrête le test : ce n’est pas le jour.',
    video: 'max finger strength test no hang device',
  },
  'repeater-nohang': {
    setup: 'Penta, pieds au sol sur la balance, 4 doigts semi-arqué. L’app indique la lecture de balance visée (80 % de ta force max).',
    steps: [
      'Au bip, tire 10 s à la charge visée.',
      'Relâche 6 s (garde la main près de la prise).',
      'Recommence 12 fois : l’app compte et bipe pour toi.',
      'Si tu ne tiens plus la charge, allège en poussant sur les jambes et finis la série.',
    ],
    mistakes: ['Arquer complètement quand la fatigue monte', 'Lâcher la charge d’un coup en fin de tirage'],
    easier: 'Si tu lâches avant la 8e répétition, indique « Trop dur » à la fin : la charge baisse à 75 %.',
    harder: 'Indique « Trop facile » : la charge passe à 85 %.',
    video: 'hangboard repeaters 10 6 protocol',
  },
  'thoracic-rotation': {
    setup: 'À quatre pattes sur le sol, mains sous les épaules, genoux sous les hanches.',
    steps: ['Pose une main derrière la tête.', 'Tourne le haut du dos pour amener le coude vers le plafond, en suivant du regard.', 'Ramène le coude vers le bras d’appui.', 'Change de côté à mi-temps.'],
    mistakes: ['Bouger le bassin', 'Forcer l’amplitude'],
    video: 'quadruped thoracic rotation mobility',
  },
  'frog-dynamic': {
    setup: 'À quatre pattes, genoux écartés plus larges que les hanches, pieds en dehors.',
    steps: ['Recule doucement les fesses vers les talons.', 'Reviens en avant.', 'Va un peu plus loin à chaque passage, sans douleur.'],
    mistakes: ['Creuser le bas du dos', 'Rebondir'],
    video: 'dynamic frog stretch rock back',
  },
  'active-high-step': {
    setup: 'Debout, une main sur un mur si besoin pour l’équilibre (pas d’appui sur la jambe).',
    steps: ['Monte un genou le plus haut possible devant toi, sans t’aider des mains.', 'Tiens 2 s en haut.', 'Redescends lentement, puis change de jambe.'],
    easier: 'Genou un peu moins haut.',
    video: 'active hip flexion mobility climbing high step',
  },
  'deep-squat': {
    setup: 'Debout, pieds un peu plus larges que les hanches, pointes légèrement ouvertes.',
    steps: ['Descends le plus bas possible en gardant les talons au sol.', 'Pousse les genoux vers l’extérieur avec les coudes.', 'Balance-toi doucement d’un côté à l’autre en respirant.'],
    easier: 'Tiens un montant de porte ou pose une cale sous les talons.',
    video: 'deep squat hold mobility',
  },
  lockoff: {
    setup: 'Suspendu à la barre, prise en supination ou pronation.',
    steps: ['Monte en traction complète.', 'Redescends jusqu’à avoir les coudes à 90° et bloque la position 5–8 s.', 'Remonte puis bloque à 120° (bras presque tendus).'],
    mistakes: ['Épaules qui remontent vers les oreilles'],
    video: 'lock off training climbing',
  },
  'archer-pullup': {
    setup: 'Prise très large sur la barre. Avec les anneaux du Penta : seulement s’ils sont accrochés à deux points écartés d’au moins 1 m (sinon l’anneau du bras tendu revient au centre et l’exercice ne marche pas).',
    steps: ['Tire vers une main en gardant l’autre bras tendu sur la barre.', 'Redescends contrôlé.', 'Alterne les côtés.'],
    easier: 'Le bras tendu peut aider davantage.',
    video: 'archer pull up tutorial',
  },
  'explosive-pullup': {
    setup: 'Suspendu bras tendus, prise largeur d’épaules, gainé.',
    steps: [
      'Tire le plus vite possible, en visant la poitrine (ou le bas du sternum) à la barre.',
      'Contrôle la descente, marque une demi-seconde bras tendus, recommence.',
      'Dès que la vitesse baisse, arrête la série.',
    ],
    mistakes: ['Utiliser l’élan des jambes', 'Faire des reps lentes en fin de série'],
    harder: 'Lâcher brièvement la barre en haut (clap pull-up).',
    video: 'explosive pull up chest to bar',
  },
  'light-nohang': {
    setup: 'Penta, trous de 2 mm, pieds au sol (sur la balance si tu l’as).',
    steps: [
      'Monte la charge doucement en 2 s, effort très modéré (3–4/10).',
      'Tiens 10 s, relâche 10 s, répète selon la consigne.',
      'Prises à 2 doigts (majeur-index, majeur-annulaire) : encore plus léger, main ouverte.',
    ],
    mistakes: ['Monter en intensité « parce que c’est facile »', 'Continuer avec une gêne dans un doigt'],
    video: 'abrahangs protocol emil abrahamsson',
  },
  'grip-ring': {
    setup: 'Anneau dans une main.',
    steps: ['Serre l’anneau 1–2 s, relâche lentement.', 'Toutes les reps, puis change de main.'],
    video: 'grip ring exercise',
  },
  'hollow-body': {
    setup: 'Allongé sur le dos, bras tendus au-dessus de la tête.',
    steps: [
      'Plaque le bas du dos au sol (c’est le point clé).',
      'Décolle épaules et jambes tendues de quelques centimètres : le corps forme une banane.',
      'Tiens la position en respirant normalement.',
    ],
    mistakes: ['Bas du dos qui se creuse et décolle', 'Retenir sa respiration'],
    easier: 'Genoux pliés et/ou bras le long du corps.',
    harder: 'Bras et jambes plus près du sol.',
    video: 'hollow body hold tutorial',
  },
  'dead-bug': {
    setup: 'Sur le dos, bras tendus vers le plafond, genoux pliés à 90° au-dessus des hanches.',
    steps: [
      'Bas du dos plaqué au sol.',
      'Descends lentement le bras droit derrière la tête et la jambe gauche vers le sol (sans toucher).',
      'Reviens, puis l’autre côté. Expire en descendant.',
    ],
    mistakes: ['Dos qui se décolle', 'Aller vite'],
    video: 'dead bug exercise',
  },
  'side-plank': {
    setup: 'Sur le côté, en appui sur un avant-bras (coude sous l’épaule), jambes tendues.',
    steps: ['Monte le bassin pour aligner chevilles, hanches et épaules.', 'Tiens la position, puis change de côté.'],
    easier: 'Genoux au sol.',
    video: 'side plank form',
  },
  'l-sit': {
    setup: 'Assis au sol (ou entre deux chaises solides), mains à plat à côté des hanches.',
    steps: ['Pousse fort dans les mains pour décoller les fesses.', 'Garde les jambes tendues devant toi (ou genoux pliés).', 'Épaules basses, tiens la position.'],
    easier: 'Un pied au sol, ou genoux repliés contre la poitrine.',
    video: 'L sit progression beginner',
  },
  'hanging-knee-raise': {
    setup: 'Suspendu à la barre, bras tendus, épaules engagées.',
    steps: ['Monte les genoux vers la poitrine en enroulant le bassin.', 'Redescends lentement sans balancer.'],
    mistakes: ['Prendre de l’élan'],
    harder: 'Jambes tendues (toes-to-bar).',
    video: 'hanging knee raise form',
  },
  pushup: {
    setup: 'Mains au sol un peu plus larges que les épaules, corps gainé en planche.',
    steps: ['Descends la poitrine près du sol, coudes à ~45° du corps.', 'Pousse pour remonter bras tendus.', 'Garde 2 reps en réserve.'],
    mistakes: ['Bassin qui s’affaisse', 'Coudes à 90° du corps'],
    easier: 'Mains surélevées (table, banc).',
    harder: 'Pieds surélevés ou disque sur le dos.',
    video: 'perfect push up form',
  },
  'pike-pushup': {
    setup: 'Position de pompe, puis monte les fesses pour faire un V inversé (corps plié aux hanches).',
    steps: ['Plie les coudes pour amener le haut de la tête vers le sol, entre les mains.', 'Pousse pour remonter.'],
    easier: 'Mains plus loin des pieds.',
    harder: 'Pieds surélevés sur une chaise.',
    video: 'pike push up tutorial',
  },
  'band-external-rotation': {
    setup: 'Élastique attaché à hauteur du nombril (poignée de porte), sur le côté. Coude collé au flanc, plié à 90°, avant-bras devant le ventre.',
    steps: [
      'Garde le coude collé au corps.',
      'Tourne l’avant-bras vers l’extérieur (comme une porte qui s’ouvre) contre l’élastique.',
      'Reviens lentement. Change de côté.',
    ],
    mistakes: ['Décoller le coude', 'Élastique trop dur'],
    video: 'band external rotation shoulder',
  },
  ytw: {
    setup: 'Allongé sur le ventre, front posé au sol (ou sur une serviette), bras devant.',
    steps: [
      'Y : bras tendus en diagonale au-dessus de la tête (forme de Y), pouces vers le haut, décolle les bras du sol 2 s.',
      'T : bras écartés sur les côtés (forme de T), décolle-les 2 s en serrant les omoplates.',
      'W : coudes pliés, mains au niveau des épaules (forme de W), décolle coudes et mains 2 s.',
      'Enchaîne Y-T-W = 1 rep. Pas besoin de charge.',
    ],
    mistakes: ['Lever la tête ou cambrer le dos', 'Hausser les épaules'],
    video: 'prone Y T W exercise',
  },
  'band-face-pull': {
    setup: 'Élastique attaché à hauteur du visage, tiens-le à deux mains, bras tendus devant.',
    steps: ['À deux mains. Tire l’élastique vers ton front en écartant les coudes vers l’extérieur et vers le haut.', 'Finis mains à côté des oreilles, pouces vers l’arrière.', 'Reviens lentement.'],
    video: 'band face pull',
  },
  'finger-extension': {
    setup: 'Un élastique (élastique de bureau épais ou bande spéciale) autour des 5 doigts, au niveau des ongles. Les deux mains en même temps (un élastique par main) ou l’une après l’autre.',
    steps: ['Ouvre la main au maximum contre l’élastique.', 'Reviens lentement. Enchaîne les reps.'],
    easier: 'Élastique plus fin.',
    video: 'finger extensor band exercise climbers',
  },
  'wrist-extension': {
    setup: 'Une main à la fois. Assis, avant-bras posé sur la cuisse (ou une table), paume vers le bas, poignet dépassant dans le vide, une petite bouteille d’eau (0,5–1,5 L) dans la main.',
    steps: ['Laisse le poignet descendre doucement.', 'Relève le dos de la main vers le plafond, seul le poignet bouge.', 'Redescends lentement (3 s).', 'Fais toutes les reps, puis change de main.'],
    mistakes: ['Lever l’avant-bras de la cuisse', 'Charge trop lourde (douleur au coude = trop lourd)'],
    video: 'reverse wrist curl',
  },
  'shoulder-mobility': {
    setup: 'Debout, un élastique, une serviette ou un bâton tenu à deux mains, prise large.',
    steps: ['Passe le bâton de devant à derrière toi bras tendus, puis reviens (10 fois).', 'Étirement pectoraux contre un chambranle de porte, 30 s par côté.', 'Étirement dorsal : mains sur une table, recule en poussant la poitrine vers le sol, 30 s.'],
    video: 'shoulder dislocates band mobility',
  },
  'forearm-mobility': {
    setup: 'Debout ou assis.',
    steps: ['Bras tendu, paume vers le haut, tire doucement les doigts vers toi 20 s, puis paume vers le bas 20 s.', 'Glissements tendineux : poing, crochet, table, main plate, 10 fois.', 'Tout doux : aucune douleur.'],
    video: 'tendon gliding exercises',
  },
  'hip-mobility': {
    setup: 'Au sol.',
    steps: ['Fente basse genou au sol, 40 s par côté.', 'Position grenouille (genoux écartés, à 4 pattes), recule les fesses 60 s.', 'Squat profond tenu 60 s.'],
    video: 'hip mobility climbing',
  },
}

export const videoUrl = (q: string) => `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`
