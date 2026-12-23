export type OriginalRow = {date:string;realtime_start:string;realtime_end:string;value:string};
const days = (a: string,b: string)=>(Date.parse(a)-Date.parse(b))/86400000;

function validate(rows: OriginalRow[], name: string) {
  if (!rows.length || rows.some((row,i)=>
    (i>0&&rows[i-1].date>=row.date)||row.realtime_start<row.date||
    !Number.isFinite(days(row.realtime_start,row.date))||
    (row.value!=="."&&(!Number.isFinite(Number(row.value))||Number(row.value)<=0)))) {
    throw Error("Invalid original release series: "+name);
  }
}

export function claimsSignals(series: Record<string,OriginalRow[]>, weeks: {date:string}[],
  weightsFor: (symbol:string)=>number[]) {
  const claims=series.ICSA, payroll=series.USPRIV;
  validate(claims,"ICSA");
  validate(payroll,"USPRIV");
  const jobs=payroll.filter(row=>row.value!==".");
  const normalized=claims.filter(row=>row.value!==".").map(claim=>{
    const employment=jobs.filter(row=>row.realtime_start<claim.realtime_start&&row.date<=claim.date).at(-1);
    if (!employment||days(claim.date,employment.date)>90) return {claim,employment:null,ratio:null};
    return {claim,employment,ratio:Number(claim.value)/(1000*Number(employment.value))};
  });
  const signals=weeks.map(week=>{
    const observed=normalized.filter(row=>row.claim.realtime_start<week.date).slice(-56);
    const latest=observed.at(-1);
    const complete=observed.length===56&&!!latest&&days(week.date,latest.claim.date)<=14&&
      observed.every((row,i)=>row.ratio!==null&&(i===0||days(row.claim.date,observed[i-1].claim.date)===7));
    let current: number|null=null, median: number|null=null;
    if (complete) {
      const earlier=observed.slice(0,52).map(row=>row.ratio!).sort((a,b)=>a-b);
      median=(earlier[25]+earlier[26])/2;
      current=observed.slice(52).reduce((sum,row)=>sum+row.ratio!,0)/4;
    }
    const selected=complete&&current!<=median!?"IEF":"SPY";
    return {date:week.date,latest:latest??null,current,median,fallback:!complete,selected,weights:weightsFor(selected)};
  });
  return {signals,audit:{claimsRows:claims.length,payrollRows:payroll.length,firstClaims:claims[0].date,
    firstPayroll:payroll[0].date,normalized:normalized.filter(row=>row.ratio!==null).length,normalizedRows:normalized}};
}
