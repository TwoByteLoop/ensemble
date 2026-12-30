/*
 * The ordinary HA source is always Home. A browser can opt into a separate forecast without
 * changing the shared profile. Only a manually selected city ID and name are remembered.
 * Coordinates from geolocation never enter storage or an HA request.
 */
const weatherProviders = {
  search: "https://geocoding-api.open-meteo.com/v1/search",
  city: "https://geocoding-api.open-meteo.com/v1/get",
  forecast: "https://api.open-meteo.com/v1/forecast",
};
const weatherAttribution = '<p class="wx-credit">Weather by <a href="https://open-meteo.com/" ' +
  'target="_blank" rel="noopener noreferrer">Open-Meteo</a> · CC BY 4.0 · Location data by GeoNames</p>';

function forecastPlaceName(city, region, country) {
  const clean = (s) => typeof s === "string" ? s.trim() : "";
  const place = clean(city);
  if (!place || /^(home|unknown|unavailable|home forecast)$/i.test(place)) return "";
  let part = clean(region);
  const code = clean(country).toUpperCase();
  if (code === "GB" || code === "UNITED KINGDOM") part = "UK";
  if (code === "US" || code === "USA" || code === "CA" || code === "CANADA" || !code) {
    const states = "Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|Wisconsin|Wyoming|District of Columbia|Alberta|British Columbia|Manitoba|New Brunswick|Newfoundland and Labrador|Northwest Territories|Nova Scotia|Nunavut|Ontario|Prince Edward Island|Quebec|Saskatchewan|Yukon".toLowerCase().split("|");
    const codes = "AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC AB BC MB NB NL NT NS NU ON PE QC SK YT".split(" ");
    part = codes[states.indexOf(part.toLowerCase())] || part;
  }
  const context = part && part !== place ? part : code;
  return context && !place.includes(",") ? place + ", " + context : place;
}

// WMO weather codes, converted to the condition names used by the existing forecast renderer.
function forecastCondition(code, day = 1) {
  if (!Number.isFinite(code)) return "unknown";
  if (code === 0) return day ? "sunny" : "clear-night";
  if (code <= 2) return "partlycloudy";
  if (code === 3) return "cloudy";
  if (code <= 48) return "fog";
  if ([56,57,66,67].includes(code)) return "snowy-rainy";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "snowy";
  if (code >= 95) return "lightning-rainy";
  return [65,82].includes(code) ? "pouring" : "rainy";
}

function deviceForecast(input) {
  const {current, hourly, daily, timezone: zone} = input;
  if (!zone || !Number.isFinite(current?.temperature_2m) || !Number.isFinite(current.weather_code))
    throw Error("No current conditions");
  new Intl.DateTimeFormat(undefined,{timeZone:zone}); // Reject an invalid provider time zone.
  const rows = (data, days) => data.time.map((time, i) => ({
    // Provider days are local midnight. Noon keeps a daily row on the right date across DST.
    datetime: new Date((time + (days ? 43200 : 0)) * 1000).toISOString(),
    condition: forecastCondition(data.weather_code[i],data.is_day?.[i]),
    temperature: (days ? data.temperature_2m_max : data.temperature_2m)[i],
    templow: days ? data.temperature_2m_min[i] : undefined,
    precipitation_probability: (days ? data.precipitation_probability_max : data.precipitation_probability)?.[i],
  })).filter(row => Number.isFinite(row.temperature) && (!days || Number.isFinite(row.templow)));
  const forecast = {daily:rows(daily,true).slice(0,6), hourly:rows(hourly,false)
    .filter(row=>Date.parse(row.datetime)>Date.now()).slice(0,24)};
  if (!forecast.hourly.length || forecast.daily.length < 6) throw Error("Incomplete forecast");
  const attributes = {
    friendly_name:"Open-Meteo", temperature:current.temperature_2m,
    apparent_temperature:current.apparent_temperature, humidity:current.relative_humidity_2m,
    wind_speed:current.wind_speed_10m, wind_speed_unit:input.current_units?.wind_speed_10m,
    observation_time:new Date(current.time*1000).toISOString(),
  };
  return {zone, forecast, attributes, weather:{
    value:attributes.temperature, temp:Math.round(attributes.temperature)+"°",
    s:forecastCondition(current.weather_code,current.is_day),
  }};
}

class WeatherLocation {
  weatherPreference() {
    const prefs=this.preference("weather-location") || {};
    return {mode:["current","city"].includes(prefs.mode)?prefs.mode:"home",
      city: Number.isSafeInteger(prefs.city?.id) && typeof prefs.city.name==="string" ? prefs.city : null,
      homeLabel: prefs.homeLabel?.source===this.d.weather ? prefs.homeLabel : null};
  }

  homePlace() {
    const attrs=this.attr(this.d.weather);
    const city=forecastPlaceName(attrs.city || attrs.locality,attrs.state_code || attrs.region || attrs.state,
      attrs.country_code || attrs.country);
    const label=this.d.weatherLocation?.trim() || city || this.d.weatherArea?.trim();
    return !label || /^home forecast$/i.test(label) ? "Home" : label;
  }

  weatherSelection(weatherPanel) {
    const p=this.weatherPreference(), local=weatherPanel?.regional;
    const mode=local?.mode || "home";
    if (mode==="city") return {mode, name:local.name, alias:p.city?.id===local.id?p.city.alias:""};
    if (mode==="current") return {mode,name:"Current Location",alias:local.alias};
    return {mode,name:this.homePlace(),alias:p.homeLabel?.name};
  }

  weatherPicker(panel) {
    const p=this.weatherPreference(), parent=this.stack.at(-2);
    const selected=this.weatherSelection(parent);
    const option=(mode,title,text,icon)=>line(icon,title,(p.mode===mode?"Selected · ":"")+text,"place:"+mode,
      p.mode===mode?"gold":"");
    const notice=panel.notice ? '<p class="help" role="status">'+escapeHtml(panel.notice)+'</p>' : "";
    const input=(label)=>'<input class="place-field" maxlength="80" type="text" autocomplete="off" '+
      'aria-label="'+escapeHtml(label)+'" placeholder="'+escapeHtml(label)+'" value="'+escapeHtml(panel.text||"")+'">';
    if(panel.step==="current") return ["Current Location",helpText(
      "While Weather is open, this device will send your approximate location to Open-Meteo to update your forecast. Location updates stop when Weather closes. This choice is remembered on this device.")+
      renderButton("place:allow","Use Current Location","wide glass")+weatherAttribution];
    if(panel.step==="city") return ["Choose Location",helpText(
      "Search sends the city name to Open-Meteo. Selecting a city shares its location with Open-Meteo for forecasts on this device. No device location is needed.")+
      input("City or region")+renderButton("place:search",panel.busy?"Searching…":"Search","wide glass","",!!panel.busy)+
      notice+list(joinMarkup(panel.results||[],(city,i)=>line("wxPin",city.name,city.context,"place:choose:"+i)))+weatherAttribution];
    if(panel.step==="label") return ["Display Name",helpText("Only the label changes. The forecast stays with "+selected.name+"."+
      (selected.mode==="current"?" This label lasts until you move or close Weather.":""))+
      input("Preferred name")+renderButton("place:save","Save","wide glass")+
      renderButton("place:auto","Use automatic name","wide glass")];
    const provider=parent?.regional?"Open-Meteo":this.displayName(this.attr(this.d.weather).friendly_name,"Home Assistant");
    const device=this.clientWidth<600?"this phone or browser":"this browser";
    return ["Weather Location",helpText("Forecast for "+selected.name+" · "+provider)+
      list(option("home","Home",this.homePlace(),"house")+
        option("current","Current Location","Follow this device while Weather is open.","wxPin")+
        option("city","Choose Location",p.city?.name||"Find a city or region.","search")+
        line("edit","Display Name",selected.alias||"Automatic · "+selected.name,"place:label"))+
      helpText("Changes apply to "+device+" only. Home Assistant supplies Home. Other locations use Open-Meteo.")+
      notice+(this.d.admin&&this.d.discovery?renderButton("place:source","Home forecast settings","wide glass"):"")];
  }

  bindWeatherPicker(body,panel) {
    const field=body.querySelector(".place-field");
    if(!field)return;
    field.oninput=()=>panel.text=field.value;
    field.onkeydown=event=>{
      if(event.key==="Enter"&&!event.isComposing){
        event.preventDefault();
        this.act(panel.step==="city"?"place:search":"place:save");
      }
    };
  }

  // No HA tokens, cookies, referring URL, or fallback to another host. Requests are only
  // initiated after an explicit search or a previously selected location mode.
  async requestWeather(kind,params,panel) {
    if(this.options?.preview || this.options?.draftPreview || this.stack.at(-1)!==panel || document.hidden || !this.isConnected)
      throw Error("Forecast closed");
    this.weatherRequest?.abort();
    const controller=this.weatherRequest=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),12000);
    try {
      const response=await fetch(weatherProviders[kind]+"?"+new URLSearchParams(params),{
        credentials:"omit",redirect:"error",cache:"no-store",referrerPolicy:"no-referrer",signal:controller.signal,
      });
      if(!response.ok)throw Error("Forecast unavailable");
      const data=await response.json();
      if(this.weatherRequest!==controller || this.stack.at(-1)!==panel || document.hidden || !this.isConnected)
        throw Error("Forecast closed");
      return data;
    } finally {
      clearTimeout(timeout);
      if(this.weatherRequest===controller)this.weatherRequest=null;
    }
  }

  stopWeatherUpdates() {
    this.weatherRequest?.abort();
    this.weatherRequest=null;
    if(this.locationWatcher!=null)navigator.geolocation?.clearWatch(this.locationWatcher);
    this.locationWatcher=null;
    this.locationSession=null;
    if(this.weatherPermission)this.weatherPermission.onchange=null;
    this.weatherPermission=null;
  }

  async placeAction(action,arg) {
    const panel=this.stack.at(-1);
    if(!action&&panel?.[0]==="weather"){
      this.stopWeatherUpdates();
      return this.open(["weatherPlace"]);
    }
    if(panel?.[0]!=="weatherPlace" || !this.d?.weather)return;
    const p=this.weatherPreference(), parent=this.stack.at(-2);
    if(parent?.[0]!=="weather")return;
    const selected=this.weatherSelection(parent);
    const finish=(askForLocation=false)=>{
      this.stopWeatherUpdates();
      this.preference("weather-location",p);
      this.stack.pop();
      const target=["weather"];
      target.askForLocation=askForLocation;
      return this.open(target);
    };
    const form=(step,text="")=>{
      this.stopWeatherUpdates();
      Object.assign(panel,{step,text,notice:"",results:[],busy:false});
      this.draw();
      this.$(".place-field")?.focus({preventScroll:true});
    };
    if(action==="back"){
      if(panel.step)return form("");
      this.stack.pop();
      return this.open(["weather"]);
    }
    if(action==="source"&&this.d.admin&&this.d.discovery){
      this.stack.pop();
      return this.act("studio:weather");
    }
    if(action==="home"){p.mode="home";return finish()}
    if(action==="label")return form("label",selected.alias||"");
    if(["save","auto"].includes(action)&&panel.step==="label"){
      const name=action==="auto"?"":(panel.text||"").trim().slice(0,80);
      if(selected.mode==="city"&&p.city)p.city.alias=name;
      else if(selected.mode==="current")this.pendingWeatherLabel={name,point:parent.regional.point};
      else p.homeLabel=name?{source:this.d.weather,name}:null;
      return finish();
    }
    if(this.options?.preview){
      panel.notice="Other locations are available in Home Assistant. This preview stays offline.";
      return this.draw(true);
    }
    if(action==="current"||action==="city")return form(action);
    if(action==="allow"&&panel.step==="current"){p.mode="current";return finish(true)}
    if(action==="search"&&panel.step==="city"&&!panel.busy){
      const name=(panel.text||"").trim();
      if(name.length<2){panel.notice="Enter at least two letters.";return this.draw(true)}
      panel.busy=true;panel.results=[];panel.notice="";this.draw(true);
      try{
        const data=await this.requestWeather("search",{name,count:10,language:"en"},panel);
        panel.results=(data.results||[]).filter(place=>Number.isSafeInteger(place.id)&&place.name)
          .map(place=>({id:place.id,name:forecastPlaceName(place.name,place.admin1,place.country_code),
            context:[place.admin2,place.admin1,place.country].filter(Boolean).join(" · ")}));
        if(!panel.results.length)panel.notice="No matching cities. Try another spelling.";
      }catch{panel.notice="City search is unavailable. Try again."}
      if(this.stack.at(-1)===panel&&panel.step==="city"){panel.busy=false;this.draw(true)}
      return;
    }
    if(action==="choose"&&panel.step==="city"&&panel.results?.[arg]){
      const {id,name}=panel.results[arg];
      p.city={id,name,alias:p.city?.id===id?p.city.alias:""};
      p.mode="city";return finish();
    }
  }

  async startWeatherUpdates(panel) {
    const p=this.weatherPreference();
    if(p.mode==="home"||this.options?.preview||this.options?.draftPreview||document.hidden)return;
    const session=this.locationSession={};
    const active=()=>this.locationSession===session&&this.stack.at(-1)===panel&&
      !!this.d?.weather&&this.isConnected&&!document.hidden;
    const fail=message=>{
      if(!active())return;
      this.stopWeatherUpdates();
      panel.regional=null;
      panel.placeNotice=message+" Showing Home.";
      this.draw(true);
    };
    const near=(a,b)=>Math.hypot((a[0]-b[0])*111,(a[1]-b[1])*111*Math.cos(a[0]*Math.PI/180))<3;
    let prior, sequence=0;
    const update=async (lat,lon)=>{
      if(!active()||![lat,lon].every(Number.isFinite))return;
      const point=[+lat.toFixed(2),+lon.toFixed(2)];
      if(prior&&near(prior,point))return;
      prior=point;
      const current=++sequence;
      panel.regional=null;
      panel.placeNotice="Updating location…";
      this.draw(true);
      const fahrenheit=this.weather().unit==="°F";
      try {
        const data=await this.requestWeather("forecast",{
          latitude:point[0],longitude:point[1],timezone:"auto",timeformat:"unixtime",forecast_days:7,
          temperature_unit:fahrenheit?"fahrenheit":"celsius",wind_speed_unit:fahrenheit?"mph":"kmh",
          current:"temperature_2m,weather_code,relative_humidity_2m,wind_speed_10m,apparent_temperature,is_day",
          hourly:"temperature_2m,weather_code,precipitation_probability,is_day",
          daily:"temperature_2m_max,temperature_2m_min,weather_code,precipitation_probability_max",
        },panel);
        if(!active()||current!==sequence)return;
        const regional=deviceForecast(data);
        const label=this.pendingWeatherLabel;
        this.pendingWeatherLabel=null;
        panel.regional={...regional, mode:p.mode, point, name:p.city?.name, id:p.city?.id,
          alias:label&&near(label.point,point)?label.name:""};
        panel.placeNotice="";
        this.draw(true);
      } catch {if(current===sequence)fail("The selected forecast is unavailable.")}
    };
    if(p.mode==="city"){
      try{
        const city=await this.requestWeather("city",{id:p.city.id},panel);
        if(city.id!==p.city.id||![city.latitude,city.longitude].every(Number.isFinite))throw Error();
        return update(city.latitude,city.longitude);
      }catch{return fail("The selected city is unavailable.")}
    }
    try{
      if(!navigator.geolocation)return fail("Location is unavailable.");
      const permission=await navigator.permissions?.query({name:"geolocation"}).catch(()=>null);
      if(!active())return;
      if(permission){
        if(permission.state==="denied")return fail("Location access is off.");
        if(permission.state==="prompt" && !panel.askForLocation)
          return fail("Select Current Location to allow access again.");
        this.weatherPermission=permission;
        permission.onchange=()=>{if(permission.state!=="granted")fail("Location access is off.")};
      }
      this.locationWatcher=navigator.geolocation.watchPosition(
        pos=>update(pos.coords.latitude,pos.coords.longitude),
        err=>fail(err.code===1?"Location access is off.":"Location is unavailable."),
        {enableHighAccuracy:false,timeout:12000,maximumAge:60000},
      );
    }catch{fail("Location is unavailable.")}
  }
}
