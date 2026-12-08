import {HttpError} from './auth.js';
import {quests} from './content.js';

export const referralTiers = [{from:1,to:5,percent:5},{from:6,to:10,percent:10},{from:11,to:null,percent:15}];
export const referralBonuses = [{from:1,to:1,points:200},{from:2,to:2,points:300},{from:3,to:3,points:500},{from:4,to:4,points:700},{from:5,to:10,points:1000},{from:11,to:20,points:1500},{from:21,to:null,points:2000}];
export const defaultPolicy = () => ({referralTierVersion:2,daily:100,streak7:1000,streak30:5000,tiers:referralTiers.map(t=>({...t})),bonuses:referralBonuses.map(t=>({...t})),taskRewards:Object.fromEntries(quests.map(q=>[q.id,q.reward]))});
export async function rewardPolicy(store) {
  const row = await store.db.prepare('SELECT revision,settings FROM reward_policy WHERE id=1').get();
  const settings=row?JSON.parse(row.settings):defaultPolicy();
  // Upgrade only the referral rates; retain saved daily, streak and task settings.
  if(settings.referralTierVersion!==2){settings.tiers=referralTiers.map(t=>({...t}));settings.referralTierVersion=2;}
  return {revision:row?.revision||0,...settings};
}
export function validatePolicy(input) {
  if (!input || typeof input !== 'object') throw new HttpError(400,'Provide reward settings.');
  const integer = (value,min,max) => {
    if (!Number.isSafeInteger(value)||value<min||value>max) throw new HttpError(400,`Reward values must be whole numbers between ${min} and ${max}.`);
    return value;
  };
  const rules=defaultPolicy();
  for(const key of ['daily','streak7','streak30']) rules[key]=integer(input[key],1,100000);
  for(const [key,field,max] of [['tiers','percent',100],['bonuses','points',100000]]) {
    if(!Array.isArray(input[key])||input[key].length!==rules[key].length) throw new HttpError(400,'Keep all referral tiers.');
    rules[key]=rules[key].map((tier,i)=>({...tier,[field]:integer(input[key][i]?.[field],1,max)}));
    if(rules[key].some((tier,i)=>i&&tier[field]<rules[key][i-1][field])) throw new HttpError(400,'Referral rewards must not decrease at higher tiers.');
  }
  for(const q of quests) rules.taskRewards[q.id]=integer(input.taskRewards?.[q.id],1,10000);
  return rules;
}
