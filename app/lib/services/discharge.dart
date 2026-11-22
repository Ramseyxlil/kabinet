/// Reminder times for a discharge sheet line, from a fixed table of common wording. No model,
/// no dose: only how many times a day, mapped to Kabinet's usual reminder times. Anything not in
/// the table gets no times, and the person sets them on the pack.
List<String> timesFromInstructions(String? text) {
  if (text == null) return const [];
  final t = ' ${text.toLowerCase()} ';
  bool has(String re) => RegExp(re).hasMatch(t);
  if (has(r'\b(qds|qid|four times|4 times|6 ?hourly|every 6 hours)\b')) return const ['06:00', '12:00', '18:00', '22:00'];
  if (has(r'\b(tds|tid|three times|3 times|8 ?hourly|every 8 hours)\b')) return const ['07:00', '15:00', '22:00'];
  if (has(r'\b(bd|bid|twice|2 times|two times|12 ?hourly|every 12 hours)\b')) return const ['08:00', '20:00'];
  if (has(r'\b(nocte|at night|at bedtime|before bed)\b')) return const ['21:00'];
  if (has(r'\b(od|once daily|once a day|daily|every morning|mane|24 ?hourly)\b')) return const ['08:00'];
  return const [];
}
