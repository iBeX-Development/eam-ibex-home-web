"""Optional read-only connectors. Only connect to your configured field source."""
import asyncio
import json
import os
import ssl
import time


def fill(packet, rules, values):
    for (name, rule), value in zip(rules.items(), values, strict=True):
        if isinstance(value, bool) or not isinstance(value, (int,float)):
            raise ValueError("Expected numeric reading")
        result = value * rule["scale"] + rule.get("offset",0)
        key, _, axis = name.partition(".")
        if key in ("velocity_rms_mm_s","acceleration_rms_m_s2","acceleration_peak_m_s2") and axis in ("x","y","z"):
            packet.setdefault(key,{})[axis]=result
        elif name in ("temperature_c","rpm"):
            packet[name]=result
        else:
            raise ValueError("Unexpected metric")
    return packet


def mqtt(c, push):
    import paho.mqtt.client as paho
    if not c["topic"] or any(s in c["topic"] for s in ("+","#")):
        raise ValueError("Configure an exact device uplink topic")
    client=paho.Client(paho.CallbackAPIVersion.VERSION2,client_id=c["client_id"],clean_session=False,manual_ack=True)
    client.tls_set_context(ssl.create_default_context(cafile=c.get("ca_file")))
    if c.get("username"):
        client.username_pw_set(c["username"],os.environ["IBEX_MQTT_PASSWORD"])
    def connected(client, userdata, flags, reason_code, properties):
        if not reason_code.is_failure:
            client.subscribe(c["topic"],qos=1)
    def receive(client,userdata,message):
        if message.topic!=c["topic"]:
            raise ValueError("Unexpected topic")
        push(json.loads(message.payload))
        if message.qos:
            client.ack(message.mid,message.qos)
    client.on_connect=connected
    client.on_message=receive
    client.connect(c["host"],c.get("port",8883),60)
    client.loop_forever()


def modbus(c, push, create, delay):
    from pymodbus.client import ModbusTcpClient
    client=ModbusTcpClient(c["host"],port=c.get("port",502),timeout=5)
    try:
        if not client.connect():
            raise ConnectionError("Modbus unavailable")
        while True:
            response=client.read_input_registers(c["start"],count=c["count"],device_id=c["unit"])
            if response.isError() or len(response.registers)!=c["count"]:
                raise ValueError("Incomplete input registers")
            readings=[]
            for rule in c["metrics"].values():
                index=rule["index"]
                if not 0<=index<c["count"]:
                    raise ValueError("Invalid register index")
                value=response.registers[index]
                if rule.get("signed") and value>=32768:
                    value-=65536
                readings.append(value)
            push(fill(create(),c["metrics"],readings))
            time.sleep(delay)
    finally:
        client.close()


async def opc(c, push, create, delay):
    from asyncua import Client
    from asyncua.crypto.security_policies import SecurityPolicyBasic256Sha256
    client=Client(url=c["url"])
    await client.set_security(SecurityPolicyBasic256Sha256,c["certificate"],c["private_key"],
                              server_certificate=c["server_certificate"])
    if c.get("username"):
        client.set_user(c["username"])
        client.set_password(os.environ["IBEX_OPC_PASSWORD"])
    async with client:
        nodes=[client.get_node(rule["node"]) for rule in c["metrics"].values()]
        while True:
            values=await client.read_values(nodes)
            push(fill(create(),c["metrics"],values))
            await asyncio.sleep(delay)


def collect(config, push, create):
    delay=max(1,int(config.get("period",60)))
    source=config["source"]
    c=config[source]
    if source=="mqtt":
        return mqtt(c,push)
    if source=="modbus":
        return modbus(c,push,create,delay)
    if source=="opcua":
        return asyncio.run(opc(c,push,create,delay))
    raise ValueError("Specify mqtt, modbus or opcua as source")
