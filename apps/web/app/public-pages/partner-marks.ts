// Brand assets, not content records: adding an entry here cannot publish a
// partner. Both public lists render only the labels and links in the database.
type Mark = {slug: string; night?: boolean; wide?: boolean; plate?: boolean};
export const partnerMarks = new Map<string, Mark>([
  ["minimax", {slug:"minimax", night:true, wide:true}],
  ["百度秒哒", {slug:"miaoda"}],
  ["waytoagi", {slug:"waytoagi", night:true, wide:true}],
  ["江西软件职业技术大学", {slug:"jxuspt", plate:true}],
  ["opcxcity", {slug:"opcxcity"}],
  ["d1v", {slug:"d1v", night:true}],
  ["d1v.ai", {slug:"d1v", night:true}],
]);
