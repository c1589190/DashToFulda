import assert from 'node:assert/strict';
import test from 'node:test';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { mapLayers, type SeatMap } from '../src/runtime/seat-map.js';
import { renderSeatMap } from '../src/terrain/seat-map.js';
import { viewport } from '../src/terrain/seat-basemap.js';

const point={lon:9.67,lat:50.55};
function sample(){
  const estimate={id:'public',status:'active' as const,stale:false,lastObservedHour:0.25,
    estimatedPosition:{lon:9.72,lat:50.60,errorRadiusKm:1,source:'not-public'}};
  const own={id:'own',name:'合成部署',location:{...point,orders:'not-public'}};
  return mapLayers({seat:'blue:fulda',atHour:.25,commandableUnits:[own],intelligence:{units:[
    estimate,{...estimate,id:'old',stale:true,lastObservedHour:0,status:'stale',estimatedPosition:{lon:9.78,lat:50.62,errorRadiusKm:3}},
    {...estimate,id:'future',lastObservedHour:1},{...estimate,id:'unknown',estimatedPosition:undefined},
    {...estimate,id:'false',status:'false-report'},{...estimate,id:'history',status:'historical'},
  ]}},[{kind:'circle',center:point,radiusKm:4}],{cities:[{id:'goal',point:{lon:9.56,lat:50.61}}],radiusKm:5});
}

test('DM 图层只用本席已知估位，保留误差和过期，不画未来、未知、误报、历史或内部属性',()=>{
  const layers=sample();
  assert.deepEqual(layers.markers.map(m=>m.id),['goal','public','old','own']);
  assert.equal(layers.markers[2]!.stale,true);assert.equal(layers.markers[2]!.radiusKm,3);
  assert.doesNotMatch(JSON.stringify(layers),/not-public/);
});

test('高清选区按标号和经纬度重绘一致，逐像素核对本方与估位，隐藏对象不影响 PNG',async()=>{
  const layers=sample(),area={focus:'F1',widthKm:36};
  const {png,info}=await renderSeatMap(layers,area);
  const direct=await renderSeatMap(layers,{center:point,widthKm:36});
  assert.equal(Buffer.compare(png,direct.png),0);
  assert.equal(info.totalVisible,4);assert.ok(Math.abs(info.widthKm-36)<.001);
  const c=createCanvas(info.width,info.height).getContext('2d');c.drawImage(await loadImage(png),0,0);
  const rgb=(ref:string)=>{const m=info.markers.find(m=>m.ref===ref)!;return [...c.getImageData(m.x,m.y,1,1).data]};
  assert.deepEqual(rgb('F1'),[20,82,173,255]);assert.deepEqual(rgb('E1'),[180,31,56,255]);
  const without:SeatMap={...layers,coverage:[]};
  const other=await renderSeatMap(without,area);assert.notEqual(Buffer.compare(png,other.png),0);
  assert.equal(other.info.coverage,0);
  const zoom=await renderSeatMap(layers,{center:point,widthKm:5});
  assert.deepEqual(zoom.info.markers.map(m=>m.ref),['F1']);
  assert.throws(()=>viewport(layers,{focus:'E9'}),/图内标号/);
  assert.throws(()=>viewport(layers,{center:{lon:0,lat:0}}),/图集范围/);
});

test('全图覆盖图集，每次只返回本席图层，密集重叠可再次按标号选中',async()=>{
  const layers=sample();
  layers.markers=Array.from({length:160},(_,i)=>({ref:`F${i+1}`,id:`unit-${i}`,point}));
  const full=await renderSeatMap(layers,{theater:true});
  assert.equal(full.info.totalVisible,160);assert.equal(full.info.omitted,60);assert.ok(full.png.length<1024**2);
  const zoom=await renderSeatMap(layers,{focus:'F158'});
  assert.equal(zoom.info.markers[0]!.ref,'F158');assert.ok(zoom.info.markers[0]!.labelled);
});
