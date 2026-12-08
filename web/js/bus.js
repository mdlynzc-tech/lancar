/* LancarBus: tiny publish/subscribe. */
window.LancarBus = {
  create: function () {
    var subs = {};
    return {
      subscribe: function (topic, fn) {
        (subs[topic] = subs[topic] || []).push(fn);
        return fn;
      },
      unsubscribe: function (topic, fn) {
        var list = subs[topic] || [];
        var i = list.indexOf(fn);
        if (i >= 0) list.splice(i, 1);
      },
      publish: function (topic, data) {
        var list = subs[topic] || [];
        for (var i = 0; i < list.length; i++) list[i](data);
      }
    };
  }
};
