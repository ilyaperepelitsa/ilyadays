// @ts-check
/**
 * Stable inventory keys, independent of the exercise catalog's broad equipment
 * filters. Never recycle an ID or widen a setup in place. A category describes
 * one apparatus or verified setup, not a guess from a model name or a photo.
 * @typedef {import("./types").GymItem} GymItem
 */

/** @param {string} id @param {string} en @param {string} ru @param {...string} exerciseIds */
const category = (id, en, ru, ...exerciseIds) => Object.freeze({
  id, name: Object.freeze({ en, ru }), exerciseIds: Object.freeze(exerciseIds),
});

/** @param {string} en @param {string} ru @param {ReturnType<typeof category>[]} entries */
const group = (en, ru, entries) => Object.freeze({
  name: Object.freeze({ en, ru }), entries: Object.freeze(entries),
});

export const EQUIPMENT_GROUPS = Object.freeze([
  group("Upper body machines", "Тренажёры для верха тела", [
    category("chest-press-stack", "Chest press · weight stack", "Жим от груди · с блоком", "machine-chest-press"),
    category("chest-press-plates", "Chest press · plates", "Жим от груди · с дисками", "plate-loaded-chest-press"),
    category("chest-press-converging", "Converging chest press · stack", "Сходящийся жим · с блоком", "converging-chest-press"),
    category("chest-press-wide", "Wide chest press · plates", "Широкий жим от груди · с дисками", "wide-chest-press"),
    category("incline-press-stack", "Incline press · weight stack", "Наклонный жим · с блоком", "machine-incline-press"),
    category("incline-press-plates", "Incline press · plates", "Наклонный жим · с дисками", "plate-loaded-incline-press"),
    category("decline-press", "Decline chest press · plates", "Жим от груди вниз · с дисками", "decline-chest-press-machine"),
    category("pec-deck", "Pec deck · chest fly", "Бабочка · сведение", "pec-deck"),
    category("reverse-fly", "Reverse fly machine", "Обратная бабочка", "reverse-pec-deck"),
    category("shoulder-press-stack", "Shoulder press · weight stack", "Жим вверх · с блоком", "machine-shoulder-press"),
    category("shoulder-press-plates", "Shoulder press · plates", "Жим вверх · с дисками", "plate-loaded-shoulder-press"),
    category("lateral-raise", "Lateral raise machine", "Отведение рук в стороны", "machine-lateral-raise"),
    category("row-stack", "Chest-supported row · weight stack", "Тяга с упором грудью · с блоком", "machine-row"),
    category("row-plates", "Iso-lateral row · plates", "Раздельная тяга · с дисками", "plate-loaded-row"),
    category("high-row", "High row · plates", "Высокая тяга · с дисками", "high-row-machine"),
    category("pulldown-plates", "Pulldown · plates", "Вертикальная тяга · с дисками", "plate-loaded-pulldown"),
    category("vertical-traction", "Vertical traction machine", "Тренажёр вертикальной тяги", "vertical-traction"),
    category("t-row-pad", "T-bar row · chest pad", "Т-тяга с упором грудью", "t-bar-row"),
    category("shrug", "Shrug machine", "Тренажёр для шрагов", "machine-shrug"),
    category("neck-four-way", "Four-way neck machine", "Четырёхсторонний тренажёр для шеи", "four-way-neck-machine"),
    category("pullover", "Pullover machine", "Пуловер в тренажёре", "machine-pullover"),
    category("assisted-pull-dip", "Assisted pull-up and dip tower", "Гравитрон · подтягивания и брусья", "assisted-pull-up", "assisted-dip"),
    category("assisted-pull", "Assisted pull-up machine", "Подтягивания с противовесом", "assisted-pull-up"),
    category("assisted-dips", "Assisted dip machine", "Брусья с противовесом", "assisted-dip"),
    category("preacher-machine", "Biceps curl machine · preacher pad", "Сгибание рук · скамья Скотта с блоком", "machine-preacher-curl"),
    category("seated-triceps-press", "Seated triceps press", "Жим на трицепс сидя", "triceps-press-machine"),
    category("triceps-extension", "Triceps extension machine", "Разгибание рук в тренажёре", "machine-triceps-extension"),
  ]),
  group("Cable stations and setups", "Блочные тренажёры и комплектация", [
    category("cable-station", "Cable station · setup unknown", "Блочный тренажёр · оснастка неизвестна"),
    category("crossover", "Crossover · handles unverified", "Кроссовер · рукоятки не проверены"),
    category("fly-pair", "Cable fly · paired handles at shoulder height", "Кроссовер · две рукоятки на уровне плеч", "cable-fly"),
    category("pulldown-bar", "Lat pulldown · seat, pads and bar", "Верхняя тяга · сиденье, упоры и гриф", "lat-pulldown"),
    category("low-row", "Seated cable row · low pulley and grip", "Горизонтальная тяга · нижний блок с рукоятью", "seated-cable-row"),
    category("high-rope", "High pulley · rope for pushdowns", "Верхний блок · канат для разгибания рук", "cable-pushdown"),
    category("face-rope", "Face-height pulley · rope", "Блок на уровне лица · канат", "face-pull"),
    category("pallof-grip", "Chest-height pulley · D-handle", "Блок на уровне груди · D-рукоять", "pallof-press", "single-arm-cable-row"),
    category("pulldown-neutral", "Lat pulldown · pads and neutral grip", "Верхняя тяга · упоры и параллельный хват", "neutral-grip-pulldown"),
    category("high-single", "High pulley · D-handle", "Верхний блок · D-рукоять", "single-arm-cable-pulldown", "cable-woodchop"),
    category("low-single", "Knee-height pulley · D-handle", "Блок у колена · D-рукоять", "bayesian-cable-curl", "cable-lateral-raise"),
    category("elbow-single", "Elbow-height pulley · D-handle", "Блок у локтя · D-рукоять", "cable-external-rotation"),
    category("fly-high", "Twin head-height pulleys · paired handles", "Два блока на уровне головы с рукоятками", "high-to-low-cable-fly"),
    category("fly-low", "Twin knee-height pulleys · paired handles", "Два блока на уровне колен с рукоятками", "low-to-high-cable-fly"),
    category("rear-fly-pair", "Shoulder-height pulleys · crossed cables", "Скрещённые тросы на уровне плеч", "cable-rear-delt-fly"),
    category("low-rope", "Low pulley · rope and walkout space", "Нижний блок · канат и место для шага", "cable-pull-through"),
    category("low-curl-bar", "Low pulley · curl bar", "Нижний блок · гриф для сгибаний", "cable-curl"),
    category("overhead-rope", "Head-height rope · overhead extensions", "Канат на уровне головы · разгибания из-за головы", "overhead-cable-triceps-extension"),
    category("high-rope-standing-crunch", "High pulley · rope and standing space", "Верхний блок · канат и место для скручиваний стоя", "standing-cable-crunch"),
    category("low-rope-curls", "Low pulley · rope for curls", "Нижний блок · канат для сгибания рук", "rope-hammer-curl"),
    category("high-rope-kneeling", "High rope · kneeling crunch space", "Верхний блок · канат и место для скручиваний на коленях", "cable-crunch"),
    category("high-bar-standing", "High bar pulley · standing pulldown space", "Верхний блок с грифом · место для тяги стоя", "straight-arm-pulldown"),
  ]),
  group("Core and lower back", "Кор и поясница", [
    category("ab-crunch", "Seated crunch machine", "Скручивание сидя в тренажёре", "machine-crunch"),
    category("ab-oblique-crunch", "Ab / oblique crunch · swivel seat, plates", "Пресс / косые · поворотное сиденье, диски", "oblique-crunch-machine"),
    category("decline-ab-bench", "Decline sit-up bench with foot pads", "Наклонная скамья для пресса с упорами", "decline-sit-up"),
    category("knee-raise-chair", "Captain’s chair · knee raises", "Упор для подъёма коленей", "captains-chair-knee-raise"),
    category("dual-lumbar", "Ab/back machine · extension mode, back pad and hip or thigh restraint", "Пресс / спина · режим разгибания, валик за спиной и фиксатор таза или бёдер", "dual-back-extension"),
    category("lumbar-machine", "Lumbar extension machine", "Тренажёр для разгибания поясницы", "lower-back-machine"),
    category("extension-bench-45", "45° back extension bench", "Скамья для гиперэкстензии 45°", "back-extension-45"),
    category("ghd-horizontal", "Horizontal glute-ham developer (GHD)", "Горизонтальный тренажёр GHD"),
    category("reverse-hyper", "Reverse hyperextension machine", "Обратная гиперэкстензия", "reverse-hyperextension"),
    category("torso-rotation", "Rotary torso machine", "Тренажёр для поворотов корпуса", "rotary-torso-machine"),
    category("ab-wheel", "Ab wheel", "Ролик для пресса", "ab-wheel-rollout"),
  ]),
  group("Leg machines", "Тренажёры для ног", [
    category("leg-press", "Leg press · setup unknown", "Жим ногами · тип неизвестен"),
    category("leg-press-sled-45", "45° leg press · plate sled", "Жим ногами 45° · платформа с дисками", "leg-press-45"),
    category("leg-press-seated", "Seated leg press · weight stack", "Жим ногами сидя · с блоком", "seated-leg-press"),
    category("leg-curl-prone", "Prone leg curl machine", "Сгибание ног лёжа", "lying-leg-curl"),
    category("leg-curl-seated", "Seated leg curl machine", "Сгибание ног сидя", "seated-leg-curl"),
    category("leg-extension", "Leg extension machine", "Разгибание ног", "leg-extension"),
    category("v-squat", "V-squat machine", "Тренажёр для V-приседаний", "v-squat"),
    category("belt-squat", "Belt squat station with belt", "Тренажёр для приседаний с поясом", "belt-squat"),
    category("leg-press-calf", "Plate-loaded leg press · calf platform", "Жим ногами с дисками · упор для икр", "leg-press-calf-raise"),
    category("nordic-pad", "Nordic bench · ankle rollers", "Скамья для нордических сгибаний с упорами", "nordic-hamstring-curl"),
    category("kickback", "Glute kickback machine", "Тренажёр для отведения ноги назад", "glute-kickback-machine"),
    category("abductor", "Hip abduction machine", "Разведение ног", "hip-abduction-machine"),
    category("adductor", "Hip adduction machine", "Сведение ног", "hip-adduction-machine"),
    category("hack-squat", "Hack squat machine", "Гакк-машина", "hack-squat"),
    category("hip-thrust", "Hip thrust machine", "Тренажёр для ягодичного моста", "machine-hip-thrust"),
    category("calf-standing", "Standing calf raise machine", "Икры стоя в тренажёре", "standing-calf-raise-machine"),
    category("calf-seated", "Seated calf raise machine", "Икры сидя в тренажёре", "seated-calf-raise-machine"),
  ]),
  group("Free weights and stations", "Свободные веса и стойки", [
    category("rack", "Rack · setup unknown", "Стойка · комплектация неизвестна"),
    category("squat-rack-bar", "Squat rack with barbell and plates", "Стойка для приседа со штангой и дисками", "barbell-back-squat"),
    category("pull-up-bar", "Pull-up bar · unassisted", "Турник · без противовеса", "pull-up"),
    category("dip-bars", "Dip bars · unassisted", "Брусья · без противовеса", "dip"),
    category("smith", "Smith machine", "Машина Смита"),
    category("chin-bar", "Chin-up bar · underhand grip", "Турник · обратный хват", "chin-up"),
    category("pull-up-band", "Pull-up bar with assistance band", "Турник с петлёй для помощи", "band-assisted-pull-up"),
    category("hang-step", "Pull-up bar · step and hanging clearance", "Турник · ступень и место для виса", "dead-hang"),
    category("hang-raise", "Pull-up bar · leg raise clearance", "Турник · место для подъёма ног", "hanging-leg-raise"),
    category("inverted-bar", "Fixed waist-high bar · row space", "Низкая перекладина · место для тяги", "inverted-row"),
    category("dumbbells", "Dumbbells", "Гантели", "hammer-curl"),
    category("carry-lane", "Farmer’s carry · dumbbells and clear lane", "Прогулка фермера · гантели и свободная дорожка", "farmers-carry", "suitcase-carry"),
    category("flat-bench", "Flat bench", "Горизонтальная скамья"),
    category("adjustable-bench", "Adjustable bench", "Регулируемая скамья"),
    category("barbell", "Barbell", "Штанга"),
    category("trap-bar-set", "Trap bar with plates", "Трэп-гриф с дисками", "trap-bar-deadlift"),
    category("plates", "Weight plates", "Диски"),
    category("kettlebell", "Kettlebell", "Гиря"),
  ]),
  group("Dumbbell setups", "Комплекты с гантелями", [
    category("dumbbell-pairs", "Matched dumbbell pairs · standing space", "Парные гантели · место для работы стоя", "dumbbell-curl", "hammer-curl", "dumbbell-lateral-raise", "dumbbell-shrug", "dumbbell-rdl"),
    category("db-flat", "Dumbbell pair and flat bench", "Парные гантели и горизонтальная скамья", "dumbbell-bench-press", "dumbbell-fly", "single-arm-dumbbell-row", "dumbbell-pullover", "wrist-curl", "reverse-wrist-curl", "side-lying-external-rotation"),
    category("db-incline", "Dumbbell pair and 30–60° adjustable bench", "Парные гантели и регулируемая скамья 30–60°", "incline-dumbbell-press", "incline-dumbbell-curl", "rear-delt-dumbbell-fly", "chest-supported-dumbbell-row"),
    category("db-upright", "Dumbbell pair and upright bench", "Парные гантели и вертикальная спинка", "seated-dumbbell-shoulder-press", "dumbbell-overhead-triceps-extension"),
    category("db-squat", "Dumbbell · goblet grip and squat space", "Гантель · хват за диск и место для приседа", "goblet-squat"),
    category("db-split", "Dumbbells and knee-high split squat bench", "Гантели и скамья до колена для выпадов", "bulgarian-split-squat"),
    category("db-step", "Dumbbell · calf step and support", "Гантель · ступень и опора для икр", "single-leg-dumbbell-calf-raise"),
  ]),
  group("Barbell and Smith setups", "Комплекты со штангой и машиной Смита", [
    category("bench-rack-flat", "Flat bench · rack, safeties, bar and plates", "Горизонтальная скамья · рама с упорами, гриф и диски", "barbell-bench-press", "close-grip-bench-press"),
    category("bench-rack-incline", "30° bench · rack, safeties, bar and plates", "Скамья 30° · рама с упорами, гриф и диски", "incline-barbell-press"),
    category("landmine", "Landmine sleeve · barbell and plates", "Шарнир для грифа · штанга и диски", "landmine-press"),
    category("bar-overhead", "Racked barbell · plates and overhead clearance", "Штанга на стойках · диски и место для жима стоя", "standing-barbell-overhead-press"),
    category("bar-platform", "Barbell · plates and deadlift platform", "Штанга с дисками и помост для тяги", "conventional-deadlift", "barbell-row"),
    category("bar-thigh", "Thigh-height rack · bar and plates", "Стойки до середины бедра · гриф и диски", "barbell-rdl"),
    category("bar-glute", "Padded barbell · plates and hip thrust bench", "Штанга с накладкой, диски и скамья для моста", "barbell-hip-thrust"),
    category("ez-curl", "EZ curl bar with weights", "Нагруженный EZ-гриф", "barbell-curl", "reverse-curl"),
    category("ez-preacher", "EZ bar · weights and preacher bench", "EZ-гриф с весами и скамья Скотта", "ez-bar-preacher-curl"),
    category("ez-flat", "EZ bar · weights and flat bench", "EZ-гриф с весами и горизонтальная скамья", "skull-crusher"),
    category("smith-flat", "Smith machine with flat bench", "Машина Смита и горизонтальная скамья", "smith-bench-press"),
    category("smith-incline", "Smith machine with 30° bench", "Машина Смита и скамья 30°", "smith-incline-press"),
    category("smith-upright", "Smith machine with upright bench", "Машина Смита и вертикальная спинка", "smith-shoulder-press"),
    category("smith-stops", "Smith machine · squat space and stops", "Машина Смита · место для приседа и упоры", "smith-squat"),
  ]),
  // Identifiable apparatus without evidence of a complete exercise setup.
  // These keys deliberately supply no exercise IDs.
  group("Stations and machines · setup unverified", "Станции и тренажёры · комплектация не проверена", [
    category("chest-press-general", "Chest press · loading unknown", "Жим от груди · тип нагрузки неизвестен"),
    category("shoulder-press-general", "Shoulder press · loading unknown", "Жим вверх · тип нагрузки неизвестен"),
    category("pulldown-general", "Lat pulldown · attachment unverified", "Верхняя тяга · рукоять не проверена"),
    category("high-row-general", "High row · loading unknown", "Высокая тяга · тип нагрузки неизвестен"),
    category("lateral-plates", "Plate-loaded lateral raise", "Отведение рук · с дисками"),
    category("press-45-general", "45° leg press · loading unknown", "Жим ногами 45° · тип нагрузки неизвестен"),
    category("ab-bench-decline", "Decline abdominal bench · supports unverified", "Наклонная скамья для пресса · упоры не проверены"),
    category("ab-machine-general", "Abdominal machine · movement unknown", "Тренажёр для пресса · движение неизвестно"),
    category("extension-bench-general", "Back extension bench · angle unknown", "Гиперэкстензия · угол неизвестен"),
    category("bench-press-flat", "Flat bench press station · setup unverified", "Горизонтальный жим · комплектация не проверена"),
    category("bench-press-incline", "Incline bench press station · setup unverified", "Наклонный жим · комплектация не проверена"),
    category("lifting-platform", "Lifting platform", "Помост"),
    category("plate-tree", "Plate storage rack", "Стойка для дисков"),
    category("fixed-bar", "Fixed-weight straight barbell", "Прямая штанга фиксированного веса"),
    category("ez-bar", "EZ bar · load unknown", "EZ-гриф · нагрузка неизвестна"),
    category("light-dumbbells", "Light group exercise dumbbells", "Лёгкие гантели для групповых занятий"),
  ]),
  group("Training accessories", "Инвентарь для тренировок", [
    category("punching-bag", "Punching bag", "Боксёрский мешок"),
    category("battle-ropes", "Battle ropes", "Тренировочные канаты"),
    category("plyo-box", "Plyometric box", "Плиометрический бокс"),
    category("agility-ladder", "Agility ladder", "Координационная лестница"),
    category("balance-dome", "Balance dome", "Балансировочная полусфера"),
    category("aerobic-step", "Aerobic step", "Степ-платформа"),
    category("stability-ball", "Stability ball", "Фитбол"),
    category("medicine-ball", "Medicine ball", "Медбол"),
    category("gymnastic-rings", "Gymnastic rings", "Гимнастические кольца"),
    category("rebounder", "Rebounder · mini-trampoline", "Мини-батут · ребаундер"),
    category("aerial-hammock", "Aerial hammock · suspended fabric", "Подвесной тканевый гамак"),
    category("foam-roller", "Foam roller", "Массажный ролик"),
  ]),
  group("Cardio and accessories", "Кардио и аксессуары", [
    category("treadmill", "Treadmill", "Беговая дорожка"),
    category("bike", "Stationary bike", "Велотренажёр"),
    category("elliptical", "Elliptical", "Эллипсоид"),
    category("rower", "Rowing ergometer", "Гребной тренажёр"),
    category("ski", "Ski ergometer", "Лыжный тренажёр"),
    category("stair-climber", "Stair climber", "Лестница"),
    category("hand-gripper", "Hand gripper", "Кистевой эспандер", "gripper"),
    category("pinch-plates", "Matching smooth plates for grip work", "Парные гладкие диски для хвата", "plate-pinch"),
    category("swing-zone", "Kettlebell and clear swing area", "Гиря и место для махов", "kettlebell-swing"),
    category("band-light", "Long light resistance band · standing space", "Длинная лёгкая лента · место для работы стоя", "band-pull-apart", "band-lateral-raise"),
    category("band-chest-anchor", "Long band · secure chest-height anchor", "Длинная лента · надёжное крепление на уровне груди", "band-pallof-press"),
    category("band-face-anchor", "Light band · secure face-height anchor", "Лёгкая лента · надёжное крепление на уровне лица", "band-face-pull"),
    category("band-anchor", "Light band with elbow-height anchor", "Лёгкая лента с креплением на уровне локтя", "band-external-rotation"),
    category("neck-bench", "Flat bench · light plate and padding", "Скамья · лёгкий диск и мягкая накладка", "neck-extension", "neck-flexion"),
    category("side-plank-bench", "Stable flat bench · side plank clearance", "Устойчивая скамья · место для боковой планки", "copenhagen-adduction"),
    category("band", "Resistance band", "Эспандер"),
    category("mat", "Exercise mat", "Коврик"),
  ]),
]);

const categories = EQUIPMENT_GROUPS.flatMap(group => group.entries);
const byId = new Map(categories.map(c => [c.id, c]));

/** @param {string} [id] */
export const categoryById = id => byId.get(id ?? "");

/** @param {string} exerciseId */
export const categoriesForExercise = exerciseId => categories.filter(c => c.exerciseIds.includes(exerciseId));

/** A missing or unknown key never creates links. Explicit links are independent
 * of classification. An unlink remains effective after closing the editor.
 * @param {GymItem} item */
export function supportedExercises(item) {
  const category = categoryById(item.categoryId);
  if (!category?.exerciseIds.length) return item.exerciseIds;
  const derived = category.exerciseIds.filter(id => !item.excludedCategoryExerciseIds?.includes(id));
  return [...new Set([...item.exerciseIds, ...derived])];
}

/** @param {GymItem} item @param {string} id */
export function unlinkExercise(item, id) {
  const next = { ...item, exerciseIds: item.exerciseIds.filter(x => x !== id) };
  if (categoryById(item.categoryId)?.exerciseIds.includes(id)) {
    next.excludedCategoryExerciseIds = [...new Set([...(item.excludedCategoryExerciseIds ?? []), id])];
  }
  return next;
}
