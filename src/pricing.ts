export function project(lines:{sold:number,rev:number,profit:number,price:number,cost:number}[],drop:number){
  let base=0,oldProfit=0,sales=0,costs=0
  for(const l of lines){
    const units=l.sold*(Math.abs(l.price*l.sold-l.rev)>0.00001?1-drop/100:1)
    base+=l.rev
    oldProfit+=l.profit
    sales+=units*l.price
    costs+=units*l.cost
  }
  return {base,sales,gain:sales-base,margin:sales?(sales-costs)/sales*100:null,
    profitGain:sales-costs-oldProfit,wholesale:costs-(base-oldProfit)}
}
