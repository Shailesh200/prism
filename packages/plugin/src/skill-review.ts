/** The skill text with the generated review method between its markers. */
export function withReviewMethod(skill: string, method: string): string {
  const start = "<!-- prism:review-method:start -->";
  const end = "<!-- prism:review-method:end -->";
  const from = skill.indexOf(start);
  const to = skill.indexOf(end);
  if (from < 0 || to < from) throw new Error("review-method markers missing");
  return `${skill.slice(0, from + start.length)}\n${method}\n${skill.slice(to)}`;
}
