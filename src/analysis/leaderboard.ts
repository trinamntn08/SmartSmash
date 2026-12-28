export interface Leader { id:string; alias:string; country:string; kmh:number; rank:number }
export interface Score { alias:string; country:string; kmh:number }
const route = '/__smartsmash/leaders';
async function request<T>(body?:object,country?:string):Promise<T> {
  const response = await fetch(route + (country ? '?country=' + encodeURIComponent(country) : ''),{
    method:body ? 'POST' : 'GET',mode:'same-origin',redirect:'error',cache:'no-store',credentials:'omit',
    signal:AbortSignal.timeout(10000), headers:body ? {'Content-Type':'application/json'} : {},
    body:body ? JSON.stringify(body) : undefined,
  });
  if (!response.headers.get('Content-Type')?.includes('application/json')) throw new Error('Local leaderboard is disabled.');
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? 'Leaderboard request failed.');
  return result;
}
export async function listLeaders(country?:string) {
  const list = await request<Leader[]>(undefined,country);
  if (!Array.isArray(list) || list.some(l => !l || !Number.isInteger(l.rank) || l.rank<1 || !Number.isFinite(l.kmh)
    || l.kmh<=0 || ![l.id,l.country,l.alias].every(value=>typeof value==='string'))) throw new Error('Invalid leaderboard response.');
  return list;
}
export function submitScore({alias,country,kmh}:Score) {
  return request<{id:string;receipt:string}>({action:'submit',alias,country,kmh});
}
export function removeScore(id:string,receipt:string) {return request({action:'remove',id,receipt});}
export function reportScore(id:string) {return request({action:'report',id});}
export function getScoreStatus(id:string,receipt:string) {
  return request<{status:'pending'|'approved'|'rejected'; reason?:string}>({action:'status',id,receipt});
}
