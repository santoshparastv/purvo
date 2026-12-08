// Versioned content: existing attempts store a complete immutable snapshot.
export const quest = {
  id: 'ton-basics-v1', title: 'Your first steps in TON.', version: 1,
  reward: 500, count: 4, pass: 3, seconds: 10, attemptsPerDay: 3,
  lessons: [
    {title: 'Your wallet. Your keys.', text: 'A wallet holds the keys that control your assets. A public address can receive funds. Keep your secret recovery phrase private. Support must never ask for it.'},
    {title: 'TON pays the network.', text: 'TON pays network fees on The Open Network. USDT on TON is a separate asset. tPRU is not automatically TON, USDT or a future token.'},
    {title: 'Connect with care.', text: 'Connecting a wallet does not automatically make a payment. Before approving a transaction, review the destination, amount and permissions. No recovery phrase is needed to receive a reward.'}
  ],
  questions: [
    {text: 'Which must you keep secret?', options: ['Your public wallet address', 'Your recovery phrase', 'The network name'], correct: 1},
    {text: 'What pays network fees on TON?', options: ['App badges', 'Referral tPRU', 'TON'], correct: 2},
    {text: 'Is tPRU automatically TON?', options: ['No, they are separate', 'Yes, always', 'Only on weekends'], correct: 0},
    {text: 'Before approving a transaction, check...', options: ['Only the logo', 'The destination and amount', 'How popular the app is'], correct: 1},
    {text: 'Should support ask for your recovery phrase?', options: ['Yes, to release rewards', 'Never', 'Only over Telegram'], correct: 1},
    {text: 'Connecting a wallet automatically sends a payment.', options: ['True', 'False', 'Only with Premium'], correct: 1},
    {text: 'What can you share to receive a transfer?', options: ['Your recovery phrase', 'Your private key', 'Your public address'], correct: 2},
    {text: 'USDT on TON and TON are...', options: ['The same asset', 'Different assets', 'tPRU'], correct: 1}
  ]
};

function pack(id, title, category, icon, reward, lessons, questions) {
  return {id, title, category, icon, version:1, reward, count:4, pass:3, seconds:10, attemptsPerDay:3,
    lessons:lessons.map(([title,text])=>({title,text})),
    questions:questions.map(([text,answer,b,c])=>({text,options:[answer,b,c],correct:0}))};
}
quest.category='TON'; quest.icon='◇';
export const quests = [quest,
  pack('wallet-safety-v1','Keep your keys safe.','Security','◎',400,[
    ['Secrets stay with you.','A recovery phrase can restore control of a wallet. Never paste it into a chat, reward form or website promising support.'],
    ['Pause before approving.','Read the destination and amount in your wallet. If a request is unexpected, reject it and verify the source independently.'],
    ['Backups matter.','Keep a private, secure recovery backup. A public wallet address is for receiving transfers; it is not your recovery phrase.']
  ],[
    ['A reward form asks for your recovery phrase. What next?','Stop and close the form','Paste just half','Send it to support'],
    ['You receive an unexpected payment request.','Reject it and verify the source','Approve to see what happens','Share your backup'],
    ['What should a wallet backup be?','Private and secure','A public group message','An influencer comment'],
    ['Before approving, read...','The destination and amount','Only the app logo','Only the follower count'],
    ['Which is intended for receiving transfers?','A public wallet address','A recovery phrase','A private key']
  ]),
  pack('scam-signals-v1','Spot the red flags.','Security','⚑',400,[
    ['Urgency is not evidence.','Messages that demand immediate action or promise guaranteed returns deserve a pause. Popularity and professional logos are not proof of safety.'],
    ['Check the route.','Use a known official source to check a link. A familiar-looking name can hide a different address. Do not share login codes with people messaging you.'],
    ['Verify, then decide.','An unsolicited reward message is not proof that you won. Do not send a payment to unlock a tPRU balance: Build your tPRU balance through genuine participation.']
  ],[
    ['A countdown says you must send money now.','Pause and verify independently','Pay before checking','Share your login code'],
    ['A professional logo proves an app is safe.','False','Always true','Only on Telegram'],
    ['Who should receive your login code in chat?','Nobody','Anyone claiming to be support','Your referral partner'],
    ['How should you check an unexpected link?','Use a known official source','Trust the display name','Count the emojis'],
    ['Should you pay an unsolicited message to unlock rewards?','No, use only official in-app instructions','Yes, if the message looks official','Only on weekends']
  ]),
  pack('ton-connect-v1','Connect with confidence.','TON','◈',400,[
    ['A bridge to your wallet.','TON Connect links an app with your wallet. The app can read the connected address and request signatures or transactions without taking your secret keys.'],
    ['A request needs attention.','Connecting is different from approving a transaction. Review each wallet prompt. A sign-in signature and a transfer serve different purposes.'],
    ['Control the connection.','Use your wallet to review and disconnect connected apps. Disconnecting does not reverse a transaction you already approved. Wallet availability is shown on the Wallet page. tPRU remains separate from wallet assets.']
  ],[
    ['Does TON Connect require giving an app your secret keys?','No','Yes, always','Only for rewards'],
    ['Connecting and approving a transaction are...','Different actions','Always the same','tPRU claims'],
    ['A wallet prompt should be...','Reviewed before approving','Approved automatically','Forwarded with your seed phrase'],
    ['Does disconnecting reverse an approved transaction?','No','Yes, always','Only after a learning task'],
    ['Does connecting a wallet convert tPRU into TON?','No','Yes','Only after a spin']
  ]),
  pack('community-v1','Be a better community member.','Community','♡',300,[
    ['Contribute with context.','Useful questions and relevant answers help a community. Repeated messages, automated spam and fake accounts do not count as meaningful participation.'],
    ['Invites should be welcome.','Share an invitation with people who want it. In PRUVO, an eligible Telegram friend must complete their profile before their referral counts; no task is required. The first qualified friend earns the inviter 200 tPRU, with larger bonuses for later friends.'],
    ['Respect boundaries.','Do not post another person’s private information. Group participation rewards are not active in PRUVO. Guest referrals do not earn tPRU.']
  ],[
    ['Which is meaningful participation?','A relevant question','Repeated spam','Fake accounts'],
    ['When does an eligible PRUVO referral qualify?','After completing their profile','On every message','Every time the app opens'],
    ['Should you post someone else’s private information?','No','Yes, for tPRU','Only in a large group'],
    ['Can guest referrals earn tPRU?','No','Yes, unlimited','Only after midnight'],
    ['Are group participation rewards active here?','No','Yes','Only for administrators']
  ]),
  pack('pruvo-points-v1','Know your tPRU.','PRUVO','✦',300,[
    ['Participation, recorded.','tPRU is earned through activity in PRUVO. Conversion into the future PRUVO token is planned; eligibility, rate and timing will be announced.'],
    ['Earn once, learn again.','Each task reward is available once per account. Review lessons any time. Each task allows three attempts per UTC day, with four questions and ten seconds per question.'],
    ['A daily routine.','The daily claim gives 100 tPRU. You can spin up to five times per UTC day. The first is free; each of the other four requires completing a new rewarded ad. Spins award tPRU. The default leaderboard ranks earned tPRU first, excluding welcome tPRU.']
  ],[
    ['What is planned for eligible tPRU?','Future PRUVO token conversion, with terms to be announced','A guaranteed TON price','A fixed cash exchange rate'],
    ['How often can a task reward be earned?','Once per account','On every review','Every ten seconds'],
    ['What builds your daily streak?','Daily check-ins','Changing your avatar','Welcome tPRU'],
    ['What does a free daily spin cost?','Nothing','100 tPRU','A TON payment'],
    ['What ranks first on the default leaderboard?','Earned tPRU','Welcome tPRU','Your display name']
  ])
];
export const getQuest = id => quests.find(q=>q.id===id);
export const publicQuest = (q=quest) => { const {questions,...visible}=q; return visible; };
export const spinRewards = [{points:250,chance:40},{points:500,chance:30},{points:1000,chance:20},{points:2500,chance:8},{points:5000,chance:2}];
