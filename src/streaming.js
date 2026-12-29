/** Suggested launch identifiers. Never treat membership in this list as
 * evidence of installation. Prefer exact names reported by the player. */
const streamingSuggestions=[
  ["Netflix","com.netflix.ninja"],["YouTube","com.google.android.youtube.tv"],
  ["Prime Video","com.amazon.amazonvideo.livingroom"],["Disney+","com.disney.disneyplus"],
  ["Apple TV","com.apple.atve.androidtv.appletv","TV"],["Hulu","com.hulu.livingroomplus"],
  ["HBO Max","com.wbd.stream"],["Peacock","com.peacocktv.peacockandroid"],
  ["Paramount+","com.cbs.ott"],["Spotify","com.spotify.tv.android"],
  ["Plex","com.plexapp.android"],["YouTube TV","com.google.android.youtube.tvunplugged"],
  ["ESPN","com.espn.score_center"],["Crunchyroll","com.crunchyroll.crunchyroid"],
  ["Tubi","com.tubitv"],["Pluto TV","tv.pluto.android"],["Amazon Music","com.amazon.music.tv"],
  ["BBC iPlayer","bbc.iplayer.android"],["Sling TV","com.sling"],["Fubo","tv.fubo.android"],
  ["Philo","com.philo.philo.google"],["Discovery+","com.discovery.discoveryplus.androidtv"],
  ["Starz","com.bydeluxe.d3.android.program.starz"],["MUBI","com.mubi"],
  ["DAZN","com.dazn"],["MLB","com.bamnetworks.mobile.android.gameday.atbat"],
  ["NBA","com.nbaimd.gametime.nba2011"],["YouTube Music","com.google.android.youtube.tvmusic"],
  ["Pandora","com.pandora.android.atv"],["TIDAL","com.aspiro.tidal"],
  ["Deezer","deezer.android.tv"],["TuneIn","tunein.player"],["iHeartRadio","com.clearchannel.iheartradio.tv"],
  ["Jellyfin","org.jellyfin.androidtv"],["Emby","tv.emby.embyatv"],["Kodi","org.xbmc.kodi",""],
  ["VLC","org.videolan.vlc"],["The CW","com.cw.fullepisodes.android"],
  ["PBS","com.pbs.video"],["PBS Kids","org.pbskids.video"],["Twitch","tv.twitch.android.app"],
  ["Viki","com.viki.android"],["Shudder","com.dramafever.shudder"],
  ["Kanopy","com.kanopy"],["Hoopla","com.hoopladigital.android"],
  ["Haystack News","com.haystack.android"],["Red Bull TV","com.nousguide.android.rbtv"],
  ["Curiosity Stream","com.curiosity.curiositystream"],["BritBox","com.britbox.us"],
  ["Acorn TV","com.acorn.tv"],["AMC+","com.amcplus.amcfullepisodes"],
  ["Apple Music"],["The Criterion Channel"],["Dropout"],["Nebula"],["BBC Sounds"],
  ["CNN"],["Fox Sports"],["The Roku Channel"],["Tennis Channel"],["NFL"],["NHL"],
  ["Fandango at Home"],["SoundCloud"]
];

function streamingInventory(c){
  const v=c.av,states=c.card.h.states,seen=c.card.observedApps??=new Map();
  const choices=new Map(Object.entries(c.apps).map(([id,row])=>[id,[...row]]));
  const slug=name=>"stream_"+name.toLowerCase().replace(/[^a-z0-9]+/g,"_").slice(0,48);
  const clean=x=>x.toLowerCase().replace(/[^a-z0-9+]/g,"");
  const match=(name,google)=>[...choices].find(([,row])=>(google&&row[2]===google)||clean(row[0])===clean(name));
  function add(name,apple,google){
    const old=match(name,google);
    let id=old?.[0]||slug(name),ix=0;
    if(!old)while(choices.has(id))id=slug(name)+"_"+ ++ix;
    const prior=old?.[1]||[];
    choices.set(id,[prior[0]||name,prior[1]||apple||"",prior[2]||google||""]);
    return id;
  }
  for(const [name,google,apple=name] of streamingSuggestions)add(name,apple,google);
  const detected={},previous={};
  for(const k of v.preferred){
    const player=v[k],state=states[player];
    const a=!state||offline(state.state)||state.attributes?.restored?{}:state.attributes||{};
    const ids=detected[k]=new Set();
    const list=x=>Array.isArray(x)?x.filter(t=>typeof t==="string"&&t.trim()&&t.length<=160):[];
    if(k==="apple"){
      for(const src of list(a.source_list))ids.add(add(src,src,""));
    }else{
      // Android TV Remote source_list may be a list of configured suggestions.
      // Only trust installed packages that HA actually supplies for this device.
      for(const pkg of list(a.installed_packages)){
        const hit=match(pkg,pkg);
        if(hit)ids.add(hit[0]);
      }
      for(const value of list(a.source_list)){
        if(/^[a-zA-Z][\w]*(?:\.\w+)+$/.test(value))add(value,"",value);
      }
    }
    const active=k==="apple"?a.source:a.app_id;
    if(typeof active==="string"&&active&&active.length<=160){
      const name=String(a.app_name||active);
      ids.add(k==="apple"?add(active,active,""):add(name,"",active));
      const history=seen.get(player)||new Map();
      history.set(active,name);seen.set(player,history);
    }
    previous[k]=new Set();
    for(const [active,name] of seen.get(player)||[])previous[k].add(k==="apple"?add(active,active,""):add(name,"",active));
  }
  return {choices,detected,previous};
}
