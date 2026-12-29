import test from 'node:test'
import assert from 'node:assert/strict'
import { calculate, evidence, pointAt, time } from './model.mjs'

test('availability is inclusive and future speech stays hidden', () => {
  const points = [{availableMs:11},{availableMs:20}]
  assert.equal(pointAt(points,10),-1)
  assert.equal(pointAt(points,11),0)
  assert.equal(pointAt(points,19),0)
  assert.equal(pointAt(points,20),1)
  assert.equal(time(128352),'2:08.352')
  assert.equal(time(300000),'5:00.000')
})

test('merged experiences resolve the two cues and the visual hit separately', () => {
  const cue = {experience:{A:['first','second'],B:['one','two'],C:['three'],sources:['x','y']},
    sourceIndices:{A:[0,1],B:[0,0],C:[1]}}
  const rows = evidence(cue,{semantic:{B:{index:1},C:{index:0}},visual:{index:1}})
  assert.deepEqual(rows.map(r=>[r.source,r.text]),[['x','two'],['y','three'],['y','second']])
})

test('threshold, interval and habituation apply from the start without mutating the record', () => {
  const points = [1000,2000].map((timeMs,i)=>({conditions:{'B-II':{
    event:{method:'semantic',grain:'sequence',timeMs,speechIndex:i,speechKey:0,frameMs:null,
      frameKey:null,zeroVariance:false},
    candidates:[{experienceId:'experience',rank:1,score:5}]
  }}}))
  const saved = structuredClone(points)
  const reasons = options => calculate(points,'B-II',options).map(e=>e.reason)
  assert.deepEqual(reasons({sensitivity:0}),['below-threshold','below-threshold'])
  assert.deepEqual(reasons({habituation:0}),['accepted','interval'])
  assert.deepEqual(reasons({minIntervalMs:0}),['accepted','habituation'])
  assert.deepEqual(reasons({minIntervalMs:0,habituation:0}),['accepted','accepted'])
  assert.deepEqual(points,saved)
})
