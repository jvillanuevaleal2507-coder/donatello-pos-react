import {test} from "node:test";
import assert from "node:assert/strict";
import {adjustCartQuantity,cartQuantity,cartQuantityLimit,cartStockConflict} from "../src/lib/cartQuantity.js";
import {buildAtomicCheckoutParams} from "../src/lib/atomicCheckout.js";
import {saveCashierDraft,readCashierDraft} from "../src/lib/cashierDraft.js";

const chairs = {id:12,name:"Juego de sillas",stock:3,price:2100,cost:1000,code:"DON-12"};
const table = {id:13,name:"Mesa",stock:1,price:3700,cost:1800,code:"DON-13"};
const operationId = "aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa";

test("one search, multiple units in one row with recalculated subtotal",()=>{
  let cart = adjustCartQuantity([],chairs,1);
  cart = adjustCartQuantity(cart,chairs,1);
  assert.equal(cart.length,1);
  assert.equal(cartQuantity(cart,12),2);
  assert.equal(cart.reduce((sum,item)=>sum+item.qty*item.price,0),4200);
  assert.equal(cart[0].cost,1000);
  assert.equal(cart[0].price,2100);
  assert.equal(cartStockConflict(cart,[chairs]),null);
});

test("stock 0, 1, 2, 3 and rapid clicks/scans never overfill cart",()=>{
  for(const stock of [0,1,2,3]){
    const product={...chairs,stock};
    let cart=[];
    for(let i=0;i<25;i++) cart=adjustCartQuantity(cart,product,1);
    assert.equal(cart.length,stock ? 1 : 0);
    assert.equal(cartQuantity(cart,12),stock);
    assert.equal(adjustCartQuantity(cart,product,1),cart);
  }
});

test("decrement preserves other products and does not silently remove last unit",()=>{
  const original=[{...chairs,qty:2},{...table,qty:1}];
  const reduced=adjustCartQuantity(original,chairs,-1);
  assert.equal(cartQuantity(reduced,12),1);
  assert.equal(cartQuantity(reduced,13),1);
  assert.equal(cartQuantity(original,12),2);
  assert.equal(adjustCartQuantity(reduced,chairs,-1),reduced);
  assert.equal(adjustCartQuantity([],chairs,-1).length,0);
});

test("stock falling during a sale blocks checkout until cart is corrected",()=>{
  const original=[{...chairs,qty:3}];
  const refreshed={...chairs,stock:2};
  assert.equal(cartStockConflict(original,[refreshed]),original[0]);
  assert.equal(adjustCartQuantity(original,refreshed,1),original);
  const corrected=adjustCartQuantity(original,refreshed,-1);
  assert.equal(corrected[0].qty,2);
  assert.equal(cartStockConflict(corrected,[refreshed]),null);
  assert.equal(cartStockConflict(corrected,[]),corrected[0]);
  assert.equal(cartStockConflict([{...chairs,qty:1.5}],[chairs]).id,12);
});

test("respect the existing 1000-unit checkout contract and reject invalid stock/deltas",()=>{
  assert.equal(cartQuantityLimit({...chairs,stock:2000}),1000);
  for(const stock of [null,undefined,-1,1.5,NaN,Infinity,"not-stock"])
    assert.equal(cartQuantityLimit({...chairs,stock}),0);
  assert.equal(cartQuantityLimit({...chairs,stock:"3"}),3);
  const cart=[{...chairs,qty:1000}];
  assert.equal(adjustCartQuantity(cart,{...chairs,stock:2000},1),cart);
  assert.equal(adjustCartQuantity(cart,chairs,0.5),cart);
});

test("sale and layaway send a single product with exact quantities to existing atomic RPC",()=>{
  const cart=[{...chairs,qty:2},{...table,qty:1}];
  const common={cart,discountPercent:0,operationId};
  const sale=buildAtomicCheckoutParams({...common,saleMode:"sale",received:7900});
  const layaway=buildAtomicCheckoutParams({...common,saleMode:"layaway",customerName:"Prueba",depositAmount:1000});
  for(const params of [sale,layaway]){
    assert.deepEqual(params.p_items,[{id:12,qty:2,expected_price:2100},{id:13,qty:1,expected_price:3700}]);
  }
});

test("cashier recovery keeps multiple units and validates against refreshed stock",()=>{
  const storage=new Map();
  const adapter={setItem:(key,value)=>storage.set(key,value),getItem:key=>storage.get(key),removeItem:key=>storage.delete(key)};
  assert.equal(saveCashierDraft({userId:"test",cart:[{...chairs,qty:3}],received:6300,saleMode:"sale"},adapter,1000),true);
  const refreshed={...chairs,stock:2};
  const recovered=readCashierDraft("test",[refreshed],adapter,2000);
  assert.equal(recovered.cart[0].qty,3);
  assert.ok(cartStockConflict(recovered.cart,[refreshed]));
});
