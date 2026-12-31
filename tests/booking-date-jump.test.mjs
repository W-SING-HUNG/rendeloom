import test from "node:test";
import assert from "node:assert/strict";
import {dateInBookingRange,bookingDateNeedsReview,createBookingDateJump,reviewBookingDateJump,resetBookingDateJump} from "../public/booking-date-jump.js";

test("booking date navigation validates inclusive civil dates without a display-time-zone conversion",()=>{
  const normal={firstDate:"2028-02-27",lastDate:"2028-03-03",timezone:"Pacific/Chatham",from:"2028-02-29"};
  for(const date of ["2028-02-27","2028-02-29","2028-03-03"])assert.equal(dateInBookingRange(date,normal),true,date);
  for(const date of ["2028-02-26","2028-03-04","2028-02-30","2028-2-29","2028-02-29T00:00:00Z","2028-00-10","2028-02-00","",null])
    assert.equal(dateInBookingRange(date,normal),false,date);
  assert.equal(dateInBookingRange("2100-02-29",{firstDate:"2100-02-01",lastDate:"2100-03-01"}),false);
  assert.equal(dateInBookingRange("2400-02-29",{firstDate:"2400-02-01",lastDate:"2400-03-01"}),true);
});
test("a known date is not silently rebound to changed bounds, clamped date, or scheduling time zone",()=>{
  const previous={firstDate:"2028-02-27",lastDate:"2028-03-03",timezone:"Pacific/Chatham",from:"2028-02-29"},target=previous.from;
  assert.equal(bookingDateNeedsReview(previous,{...previous},target),false);
  for(const next of [{...previous,timezone:"America/New_York"},{...previous,firstDate:"2028-02-28"},{...previous,lastDate:"2028-03-02"},{...previous,from:"2028-03-01"}])
    assert.equal(bookingDateNeedsReview(previous,next,target),true);
  const state=createBookingDateJump();state.open=true;state.value=target;
  reviewBookingDateJump(state);
  assert.equal(state.open,true);assert.equal(state.value,"");assert.ok(state.notice);
  resetBookingDateJump(state);assert.deepEqual(state,{open:false,value:"",notice:""});
});
