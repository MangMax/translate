// Container-query mechanism probe: the same nesting as the real channel
// card (scroll padding 14, card border 1, row padding) so measured widths
// transfer. The probe text carries @max-[400px]:hidden; the control text
// carries no container query.
import { Text, View, mount } from "nsh";
import { Window } from "nsh/desktop";

function Probe() {
  return (
    <View style={{ flex: 1, paddingHorizontal: 14, paddingTop: 10 }}>
      <View
        class="@container"
        style={{
          borderRadius: 8,
          borderWidth: 1,
          borderColor: "#444",
          backgroundColor: "#333",
        }}
      >
        <View class="flex-row items-center" style={{ minHeight: 32, paddingLeft: 10, paddingRight: 8 }}>
          <Text accessibilityLabel="probe-name">Magpie</Text>
          <Text
            class="@max-[400px]:hidden"
            accessibilityLabel="probe-hint"
            style={{ marginLeft: 8, flexShrink: 1 }}
          >
            error hint text
          </Text>
          <Text accessibilityLabel="probe-control" style={{ marginLeft: 8 }}>
            control
          </Text>
        </View>
      </View>
    </View>
  );
}

mount(() => (
  <Window id="main" title="cq-probe" defaultSize={{ width: 560, height: 300 }}>
    <Probe />
  </Window>
));
