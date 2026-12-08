const clean=value=>String(value||'').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim().slice(0,100);
const usable=value=>{const name=clean(value);return /^(?:@?user_[a-f0-9]{16}|fren)$/i.test(name)?'':name;};
export function displayName(row,fallback='Member'){
 return usable(row?.full_name||row?.fullName)||usable(row?.username)||usable(row?.name)||fallback;
}
export async function notificationName(store,uid){
 const row=await store.db.prepare('SELECT a.full_name,a.username,u.name FROM users u LEFT JOIN accounts a ON a.user_id=u.id WHERE u.id=?').get(uid);
 return displayName(row,'Your friend');
}
