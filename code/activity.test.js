import test from 'node:test';
import assert from 'node:assert/strict';
import {activities, activityOf, pictogram} from './activity.js';
import {defaults} from './rules.js';

test('badges follow execution, including instant steps, stolen items and trips outside', () => {
  const a = {id:'s1', status:'active', intent:'go_to_class'};
  const sim = {tick:7, agents:[a], events:[{tick:7,actor:a.id,action:'move'}]};
  assert.equal(activityOf(a,sim),'move');
  sim.tick++;
  assert.equal(activityOf(a,sim),null);
  a.action = {type:'take_item', item:'f1', object:{items:[{id:'f1',owner:'s2'}]}};
  assert.equal(activityOf(a,sim),'steal');
  a.action = null;
  sim.events.push({tick:8,actor:a.id,action:'take_item',target_owner:'s2'});
  assert.equal(activityOf(a,sim),'steal');
  a.status = 'store';
  assert.equal(activityOf(a,sim),'go_to_store');
  a.status = 'class';
  assert.equal(activityOf(a,sim),'go_to_class');
  a.status = 'active';
  sim.events.push({tick:8,actor:a.id,action:'return'});
  assert.equal(activityOf(a,sim),'return');
  a.status = 'expelled';
  assert.equal(activityOf(a,sim),null);
});

test('each non-social action has two visibly different pixel frames within its badge', () => {
  for (const type of Object.keys(defaults.durations)) {
    if (!['talk','quarrel'].includes(type)) assert.ok(activities[type], type);
  }
  for (const type of Object.keys(activities)) {
    const paint = tick => {
      const pixels = Array(13*11).fill('');
      pictogram((color,x,y,w,h) => {
        assert.ok(x>=0 && y>=0 && x+w<=13 && y+h<=11);
        for(let j=y;j<y+h;j++) for(let i=x;i<x+w;i++) pixels[j*13+i]=color;
      },type,0,0,tick);
      return pixels;
    };
    assert.notDeepEqual(paint(0),paint(1),type);
  }
});
