import {useEffect,useRef} from 'react'
import * as echarts from 'echarts/core'
import {LineChart,BarChart} from 'echarts/charts'
import {GridComponent,TooltipComponent} from 'echarts/components'
import {SVGRenderer} from 'echarts/renderers'
import {fmt,short} from './data'
echarts.use([LineChart,BarChart,GridComponent,TooltipComponent,SVGRenderer])
type Point=number|null
type Props={days:string[],values:Point[],format?:(v:number)=>string,mini?:boolean,color?:string,bar?:boolean,label:string}
export function Chart({days,values,format=fmt,mini=false,color='#2964d9',bar=false,label}:Props){
 const el=useRef<HTMLDivElement>(null)
 const formatRef=useRef(format);formatRef.current=format
 const key=JSON.stringify([days,values])
 useEffect(()=>{
    if(!el.current||!values.some(x=>x!=null))return
    const chart=echarts.init(el.current,undefined,{renderer:'svg'})
    function option(){
      const sparse=days.length>8
      const compact=(el.current?.clientWidth??0)<510
      const xy=days.map(short)
      const data=values.map(x=>x??'-')
      chart.setOption({
        animation:false,
        grid:mini?{top:4,bottom:4,left:7,right:6}:{top:14,right:compact?17:26,bottom:29,left:compact?50:68},
        tooltip:{trigger:'axis',confine:false,appendTo:'body',renderMode:'html',transitionDuration:0,
          padding:[9,12],backgroundColor:'#1c2029',borderWidth:0,textStyle:{fontFamily:'Pretendard',color:'#fff',fontSize:12},
          formatter:(p:{dataIndex:number}[])=>{const i=p[0]?.dataIndex,x=values[i]
            const escape=echarts.format.encodeHTML
            return i==null?'':escape(days[i])+'<br/>'+escape(label)+'　<b>'+escape(x==null?'미측정':formatRef.current(x))+'</b>'},
          axisPointer:{type:bar?'shadow':'line',lineStyle:{color:'#a1aab8',type:'dashed'},shadowStyle:{color:'#f0f3f880'}}},
        xAxis:{show:!mini,type:'category',data:xy,boundaryGap:bar,axisTick:{show:false},axisLine:{show:false},
          axisLabel:{color:'#737a86',fontFamily:'Pretendard',fontSize:12,interval:sparse?(compact?6:3):compact?1:0,hideOverlap:true,margin:14}},
        yAxis:{show:!mini,type:'value',splitNumber:4,minInterval:bar?1:undefined,
          axisLabel:{color:'#747c88',fontSize:11,fontFamily:'Pretendard',formatter:(v:number)=>formatRef.current(v).replace('건','')},
          splitLine:{lineStyle:{color:'#e9ecf0',type:'dashed'}}},
        series:[{type:bar?'bar':'line',data,barMaxWidth:sparse?20:52,
          symbol:'circle',showSymbol:true,symbolSize:mini?4:sparse?5:7,
          lineStyle:{width:mini?1.8:2.4,color},itemStyle:{color,borderRadius:[4,4,0,0],borderWidth:bar||mini?0:1.5,borderColor:'white'},
          areaStyle:mini||bar?undefined:{color:new echarts.graphic.LinearGradient(0,0,0,1,[{offset:0,color:color+'25'},{offset:1,color:color+'02'}])}
        }]})
    }
    option()
    const ro=new ResizeObserver(()=>{chart.resize();option()});ro.observe(el.current)
    return ()=>{ro.disconnect();chart.dispose()}
 },[key,color,bar,mini,label])
 const text=values.map((v,i)=>v==null?'':short(days[i])+' '+format(v)).filter(Boolean).join(', ')
 return <div role="img" aria-label={label+' '+(text||'측정값 없음')} ref={el}
   style={{height:mini?32:205,width:'100%',minWidth:mini?56:0,display:'grid',placeItems:'center',color:'#868e99',fontSize:13}}>
   {!text&&(mini?'—':'이 기간의 측정 기록이 없습니다.')}
 </div>
}
