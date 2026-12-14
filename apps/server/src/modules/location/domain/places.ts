// The places the client serves, from its two price sheets (Alexandria's of 10 March 2026 and Cairo's of 11 March 2026):
// each a district under its governorate, with a center and a coverage radius in meters. Coordinates are approximate, to
// about a kilometre; the radius absorbs that, and staff can correct any of them on the Locations page.

export interface Place {
  // The governorate it sits in, by its English name in domain/governorates.ts.
  governorate: string;
  nameEn: string;
  nameAr: string;
  latitude: number;
  longitude: number;
  radius: number;
}

// Governorates booked as a whole (flexible): the sheets price "to Cairo" or "to Alexandria" without naming a spot.
export const flexibleGovernorates = ["Cairo", "Giza", "Alexandria"] as const;

const km = (value: number) => value * 1000;

const place = (
  governorate: string,
  nameEn: string,
  nameAr: string,
  latitude: number,
  longitude: number,
  radiusKm: number,
): Place => ({ governorate, nameEn, nameAr, latitude, longitude, radius: km(radiusKm) });

export const places: readonly Place[] = [
  // Cairo
  place("Cairo", "Cairo Airport", "مطار القاهرة", 30.1219, 31.4056, 3),
  place("Cairo", "Nasr City", "مدينة نصر", 30.0566, 31.3301, 5),
  place("Cairo", "Heliopolis", "مصر الجديدة", 30.0911, 31.3225, 5),
  place("Cairo", "Gesr El Suez", "جسر السويس", 30.111, 31.348, 3),
  place("Cairo", "New Cairo", "التجمع", 30.03, 31.47, 8),
  place("Cairo", "Rehab", "الرحاب", 30.06, 31.492, 3),
  place("Cairo", "Madinaty", "مدينتي", 30.107, 31.639, 5),
  place("Cairo", "Shorouk", "الشروق", 30.143, 31.63, 5),
  place("Cairo", "Mostakbal City", "مستقبل سيتي", 30.15, 31.56, 5),
  place("Cairo", "Badr City", "مدينة بدر", 30.14, 31.72, 5),
  place("Cairo", "New Administrative Capital", "العاصمة الإدارية", 30.02, 31.76, 10),
  place("Cairo", "Maadi", "المعادي", 29.9602, 31.2569, 5),
  place("Cairo", "Zamalek", "الزمالك", 30.0609, 31.2197, 2),
  place("Cairo", "Downtown", "وسط البلد", 30.0478, 31.239, 3),
  place("Cairo", "Ain Shams", "عين شمس", 30.131, 31.329, 3),
  place("Cairo", "Matareya", "المطرية", 30.121, 31.313, 3),
  place("Cairo", "Zeitoun", "الزيتون", 30.105, 31.31, 3),
  place("Cairo", "Hadayek El Kobba", "حدائق القبة", 30.087, 31.281, 3),
  place("Cairo", "Helwan", "حلوان", 29.85, 31.334, 6),
  place("Cairo", "15 May City", "مدينة 15 مايو", 29.847, 31.38, 4),
  // Giza
  place("Giza", "Sphinx Airport", "مطار سفنكس", 30.109, 30.894, 3),
  place("Giza", "6th of October", "6 أكتوبر", 29.96, 30.93, 10),
  place("Giza", "Sheikh Zayed", "الشيخ زايد", 30.04, 30.98, 6),
  place("Giza", "Mohandessin", "المهندسين", 30.057, 31.2, 2),
  place("Giza", "Agouza", "العجوزة", 30.056, 31.211, 2),
  place("Giza", "Dokki", "الدقي", 30.038, 31.212, 2),
  place("Giza", "Hadayek El Ahram", "حدائق الأهرام", 29.97, 31.12, 4),
  // Alexandria
  place("Alexandria", "Borg El Arab Airport", "مطار برج العرب", 30.918, 29.696, 3),
  place("Alexandria", "Maamoura", "المعمورة", 31.284, 30.023, 3),
  place("Alexandria", "Abu Qir", "أبو قير", 31.319, 30.064, 3),
  place("Alexandria", "Agami", "العجمي", 31.095, 29.76, 5),
  // The North Coast and Matrouh
  place("Matrouh", "El Hammam City", "مدينة الحمام", 30.833, 29.39, 8),
  place("Matrouh", "Km 60", "الكيلو 60", 30.93, 29.5, 5),
  place("Matrouh", "Marina El Alamein", "مارينا", 30.825, 28.95, 6),
  place("Matrouh", "El Alamein", "العلمين", 30.83, 28.955, 8),
  place("Matrouh", "Marassi", "مراسي", 30.975, 28.74, 5),
  place("Matrouh", "Sidi Abdel Rahman", "سيدي عبد الرحمن", 30.97, 28.73, 5),
  place("Matrouh", "El Dabaa", "الضبعة", 31.033, 28.433, 8),
  place("Matrouh", "Fouka Bay", "فوكا باي", 31.07, 28.27, 4),
  place("Matrouh", "Ras El Hekma", "رأس الحكمة", 31.21, 27.87, 8),
  place("Matrouh", "Marsa Matrouh", "مرسى مطروح", 31.3543, 27.2373, 10),
  place("Matrouh", "Salloum", "السلوم", 31.552, 25.159, 8),
  place("Matrouh", "Siwa", "سيوة", 29.203, 25.519, 15),
  // The Delta, the Canal and the Nile valley near Cairo
  place("Beheira", "Damanhour", "دمنهور", 31.034, 30.468, 8),
  place("Beheira", "Wadi El Natrun", "وادي النطرون", 30.4, 30.35, 10),
  place("Monufia", "Sadat City", "مدينة السادات", 30.38, 30.51, 8),
  place("Qalyubia", "Benha", "بنها", 30.466, 31.184, 8),
  place("Qalyubia", "Obour", "العبور", 30.22, 31.48, 5),
  place("Sharqia", "10th of Ramadan", "العاشر من رمضان", 30.293, 31.742, 10),
  place("Sharqia", "Zagazig", "الزقازيق", 30.5877, 31.502, 8),
  place("Gharbia", "Tanta", "طنطا", 30.7865, 31.0004, 8),
  place("Dakahlia", "Mansoura", "المنصورة", 31.0409, 31.3785, 8),
  place("Dakahlia", "Gamasa", "جمصة", 31.444, 31.53, 5),
  place("Kafr El Sheikh", "Kafr El Sheikh City", "مدينة كفر الشيخ", 31.1107, 30.9388, 8),
  place("Damietta", "Damietta City", "مدينة دمياط", 31.4165, 31.8133, 8),
  place("Damietta", "Ras El Bar", "رأس البر", 31.513, 31.816, 4),
  place("Port Said", "Port Said City", "مدينة بورسعيد", 31.2653, 32.3019, 10),
  place("Ismailia", "Ismailia City", "مدينة الإسماعيلية", 30.5965, 32.2715, 10),
  place("Suez", "Suez City", "مدينة السويس", 29.9668, 32.5498, 10),
  place("Suez", "Ain Sokhna", "العين السخنة", 29.6, 32.32, 8),
  place("Suez", "Porto Sokhna", "بورتو السخنة", 29.53, 32.37, 3),
  place("Faiyum", "Faiyum City", "مدينة الفيوم", 29.31, 30.842, 8),
  place("Faiyum", "Tunis Village", "قرية تونس", 29.403, 30.58, 4),
  place("Beni Suef", "Beni Suef City", "مدينة بني سويف", 29.0661, 31.0994, 8),
  // The Red Sea and Sinai
  place("Red Sea", "Zaafarana", "الزعفرانة", 29.11, 32.66, 6),
  place("Red Sea", "El Gouna", "الجونة", 27.394, 33.678, 5),
  place("Red Sea", "Hurghada", "الغردقة", 27.2579, 33.8116, 10),
  place("Red Sea", "Sahl Hasheesh", "سهل حشيش", 27.04, 33.88, 4),
  place("Red Sea", "Makadi Bay", "مكادي", 26.99, 33.9, 4),
  place("Red Sea", "Soma Bay", "سوما باي", 26.845, 33.99, 4),
  place("Red Sea", "Safaga", "سفاجا", 26.747, 33.936, 6),
  place("Red Sea", "El Quseir", "القصير", 26.104, 34.277, 10),
  place("Red Sea", "Marsa Alam", "مرسى علم", 25.067, 34.89, 10),
  place("South Sinai", "Ras Sedr", "رأس سدر", 29.59, 32.71, 8),
  place("South Sinai", "Matarma Bay", "خليج المطارمة", 29.47, 32.73, 4),
  place("South Sinai", "Sharm El Sheikh", "شرم الشيخ", 27.9158, 34.3299, 12),
  place("South Sinai", "Dahab", "دهب", 28.5, 34.513, 6),
  place("South Sinai", "Nuweiba", "نويبع", 29.03, 34.66, 6),
  place("South Sinai", "Taba", "طابا", 29.49, 34.897, 5),
  // Upper Egypt
  place("Minya", "Minya City", "مدينة المنيا", 28.1099, 30.7503, 8),
  place("Minya", "Mallawi", "ملوي", 27.731, 30.842, 5),
  place("Asyut", "Asyut City", "مدينة أسيوط", 27.1809, 31.1837, 8),
  place("Sohag", "Sohag City", "مدينة سوهاج", 26.556, 31.6948, 8),
  place("Luxor", "Luxor City", "مدينة الأقصر", 25.6872, 32.6396, 10),
  place("Aswan", "Aswan City", "مدينة أسوان", 24.0889, 32.8998, 10),
];
