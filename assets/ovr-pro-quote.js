(() => {
  // Tarifs de mobilisation OVR Club existants, en centimes HT, pour quatre heures.
  const amounts=Object.freeze({2:34900,3:49900,4:59900,5:74900,6:89900,7:104900,8:114900,9:139900,10:154900});
  const money=new Intl.NumberFormat('fr-FR',{style:'currency',currency:'EUR',maximumFractionDigits:2,minimumFractionDigits:0});
  const moneyTtc=new Intl.NumberFormat('fr-FR',{style:'currency',currency:'EUR'});
  window.OVRPublicEstimate=Object.freeze({fromCounts(attendees,riders){
    if(!Number.isSafeInteger(attendees)||!Number.isSafeInteger(riders)||riders<1||attendees<riders)return null;
    const drivers=window.OVRClubStaffing?.forCourses(riders)??null;
    const ht=drivers?amounts[drivers]??null:null;
    return {drivers,riders,htText:ht===null?'Sur devis':`À partir de ${money.format(ht/100)} HT`,ttcText:ht===null?'':`À partir de ${moneyTtc.format((ht+Math.round(ht*20/100))/100)} TTC`};
  }});
})();