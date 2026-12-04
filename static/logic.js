function routes(rows,capacity,budget,minutes,cost,crew){
 if(![capacity,budget,minutes,crew].every(x=>Number.isFinite(x)&&x>0)||!Number.isFinite(cost)||cost<0)return [];
 const groups=new Map(),best=[];for(const r of rows){if(!groups.has(r.commodity))groups.set(r.commodity,[]);groups.get(r.commodity).push(r)}
 for(const [commodity,group] of groups){for(const a of group){if(!(a.buy>0))continue;for(const b of group){if(a.terminal===b.terminal||!(b.sell>a.buy))continue;const scu=Math.floor(Math.min(capacity,budget/a.buy));const investment=scu*a.buy,profit=scu*(b.sell-a.buy)-cost;if(scu<1||profit<=0)continue;best.push({commodity,from:a.terminal,to:b.terminal,scu,investment,profit,hour:profit*60/minutes,roi:profit/investment*100,share:profit/crew});}}}
 return best.sort((a,b)=>b.hour-a.hour).slice(0,100);
}
if(typeof module!=='undefined')module.exports={routes};
